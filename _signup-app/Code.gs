/**
 * VOLUNTEER SIGN-UP: THE SPREADSHEET SIDE
 *
 * This file reads the spreadsheet and saves sign-ups.
 *
 * The other files are the page people see:
 *   Index.html    the bare page
 *   Style.html    how it looks
 *   Script.html   what it shows and does
 *
 * When the page opens, Script.html calls getPageData(). After that it calls signUp() or cancelSignUp().
 *
 * To add a box to every event, change readEvents_() here and showEvent() in Script.html.
 * To add a column to every role, change readRole_() here and showRole() in Script.html.
 *
 * After changing any file, publish it:
 * Deploy > Manage deployments > pencil > Version: New version > Deploy.
 *
 * A function name ending in _ is private: the web page cannot call it.
 *
 * @OnlyCurrentDoc
 */

// The names of the tabs. If you rename a tab, change it here too.
const SETTINGS_TAB = "Settings";
const EVENTS_TAB = "Events";
const SIGNUPS_TAB = "Sign-ups"; // columns: Event date, Event, Role, Name, Email, Signed up, Status
const STATUS_COLUMN = 7;

// ==================== SHOWING THE PAGE ====================

/** Google runs this when someone opens the page. */
function doGet() {
  const page = HtmlService.createTemplateFromFile("Index").evaluate();
  page.setTitle(readSettings_()["page title"] || "Volunteer sign-up");
  page.addMetaTag("viewport", "width=device-width, initial-scale=1"); // fits phones
  page.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // lets a website embed it
  return page;
}

/** Index.html uses this to bring in Style.html and Script.html. */
function include_(fileName) {
  return HtmlService.createHtmlOutputFromFile(fileName).getContent();
}

/** Everything the page needs to draw itself. Emails are never included. */
function getPageData() {
  const settings = readSettings_();
  const daysToShow = Number(settings["days to show"]) || 60;

  const firstDay = new Date();
  const lastDay = new Date();
  lastDay.setDate(lastDay.getDate() + daysToShow);

  // Days are written like 2027-01-09, so comparing them as text puts them in date order.
  const events = readEvents_().filter(function (event) {
    return event.day >= toDay_(firstDay) && event.day <= toDay_(lastDay);
  });
  events.sort(function (a, b) {
    return a.day.localeCompare(b.day);
  });

  // Put each volunteer's name on the role they signed up for.
  const signUps = readSignUps_();
  for (const event of events) {
    for (const role of event.roles) {
      for (const person of signUps) {
        if (person.day === event.day && person.event === event.name && person.role === role.name) {
          role.people.push(person.name);
        }
      }
    }
  }

  return { settings: settings, events: events };
}

// ==================== SIGNING UP AND CANCELLING ====================

/**
 * Saves one person. The page sends the event's day and name, the role, and what they typed.
 * Sends back either { error: 'message' } or { saved: 'their name' }, plus fresh page data.
 */
function signUp(day, eventName, roleName, typedName, typedEmail) {
  const name = cleanText_(typedName);
  const email = cleanText_(typedEmail);
  const emailIsRequired = readSettings_()["ask for email"].toLowerCase() === "required";

  if (name === "") return { error: "Please type your name." };
  if (email === "" && emailIsRequired) return { error: "Please add your email." };
  // The pattern below means: something@something.something, with no spaces
  if (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { error: "That email does not look right. Please check it." };

  // Handle one person at a time, so two people cannot take the same last spot.
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const page = getPageData();
    const event = page.events.find(function (e) {
      return e.day === day && e.name === eventName;
    });
    const role =
      event &&
      event.roles.find(function (r) {
        return r.name === roleName;
      });

    if (!role) return { error: "The list just changed. Please try again.", page: page };

    const maximum = role.hasMaximum ? role.maximum : 200; // 200 stops spam on roles with no maximum
    if (role.people.length >= maximum) return { error: "Someone just took the last spot.", page: page };

    const namesTaken = role.people.map(function (person) {
      return person.toLowerCase();
    });
    if (namesTaken.includes(name.toLowerCase())) {
      return { error: "That name is already on this role. Try adding another letter.", page: page };
    }

    const eventDate = Utilities.parseDate(day, getTimeZone_(), "yyyy-MM-dd");
    getTab_(SIGNUPS_TAB).appendRow([eventDate, eventName, roleName, name, email, new Date(), "Coming"]);
    SpreadsheetApp.flush(); // finish saving before reading the list again
    return { saved: name, page: getPageData() };
  } finally {
    lock.releaseLock();
  }
}

/** Marks one person Cancelled. The row stays in Sign-ups, so your history is complete. */
function cancelSignUp(day, eventName, roleName, name) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    for (const person of readSignUps_()) {
      if (person.day === day && person.event === eventName && person.role === roleName && person.name === name) {
        getTab_(SIGNUPS_TAB).getRange(person.rowNumber, STATUS_COLUMN).setValue("Cancelled");
      }
    }
    SpreadsheetApp.flush();
    return { saved: name, page: getPageData() };
  } finally {
    lock.releaseLock();
  }
}

// ==================== READING THE SPREADSHEET ====================

/** The Settings tab as a list you can look things up in, like settings['page title']. */
function readSettings_() {
  const settings = { "ask for email": "Optional" }; // used if that row is missing
  const rows = getTab_(SETTINGS_TAB).getDataRange().getDisplayValues();
  for (const row of rows) {
    const label = row[0].trim().toLowerCase();
    settings[label] = row[1].trim();
  }
  return settings;
}

/**
 * Reads the Events tab from top to bottom, going by the label in column A:
 *   "Event name" starts a new event.
 *   "Date", "Location" and so on fill in that event.
 *   "Role" is the row of headings. Every row after it is one role.
 * Blank rows are skipped. Events without a name or a date are left out.
 */
function readEvents_() {
  const cells = getTab_(EVENTS_TAB).getDataRange();
  const text = cells.getDisplayValues(); // what you see on screen
  const values = cells.getValues(); // what is stored, which we need for real dates

  const events = [];
  let event = null; // the event being read
  let headings = null; // the headings in its "Role" row

  for (let i = 0; i < text.length; i++) {
    const rowNumber = i + 1;
    const label = text[i][0].trim().toLowerCase().replace(":", "");
    const answer = text[i][1].trim();

    if (label === "event name") {
      event = {
        name: answer,
        day: "",
        date: "",
        startTime: "",
        endTime: "",
        location: "",
        image: "",
        description: "",
        roles: [],
        firstRow: rowNumber,
        lastRow: rowNumber,
      };
      headings = null;
      events.push(event);
      continue;
    }

    if (event === null) continue; // notes above the first event
    event.lastRow = rowNumber;
    if (label === "") continue; // blank row

    if (label === "date") {
      const date = values[i][1];
      if (date instanceof Date) {
        event.day = toDay_(date); // like 2027-01-09
        event.date = formatDate_(date, "EEE, MMM d"); // like Sat, Jan 9
      }
    } else if (label === "start time") {
      event.startTime = answer;
    } else if (label === "end time") {
      event.endTime = answer;
    } else if (label === "location") {
      event.location = answer;
    } else if (label === "image link") {
      event.image = answer;
    } else if (label === "description") {
      event.description = answer;
    } else if (label === "role") {
      headings = text[i];
    } else if (headings !== null) {
      const role = readRole_(text[i], headings, event.startTime);
      const isHidden = role.hasMaximum && role.maximum === 0;
      if (!isHidden) event.roles.push(role);
    }
  }

  return events.filter(function (e) {
    return e.name !== "" && e.day !== "";
  });
}

/** Turns one row of the roles list into a role. Columns are found by the start of their heading. */
function readRole_(row, headings, startTime) {
  function read(heading) {
    for (let column = 0; column < headings.length; column++) {
      if (headings[column].trim().toLowerCase().startsWith(heading)) return row[column].trim();
    }
    return "";
  }

  const isRequired = read("required").toLowerCase() === "yes";
  return {
    name: row[0].trim(),
    description: read("what"),
    skills: read("skills"),
    section: read("when"),
    isRequired: isRequired,
    minimum: Number(read("minimum")) || (isRequired ? 1 : 0), // a required role needs at least 1
    maximum: Number(read("maximum")) || 0,
    hasMaximum: read("maximum") !== "", // blank means no limit
    arriveAt: arrivalTime_(startTime, read("arrive")),
    people: [], // filled in by getPageData()
  };
}

/** Everyone in the Sign-ups tab who has not cancelled. */
function readSignUps_() {
  const rows = getTab_(SIGNUPS_TAB).getDataRange().getValues();
  const people = [];
  for (let i = 1; i < rows.length; i++) {
    // starts at 1 to skip the headings
    const [date, event, role, name, email, signedUp, status] = rows[i];
    if (!(date instanceof Date) || name === "" || status === "Cancelled") continue;
    people.push({ rowNumber: i + 1, day: toDay_(date), event: String(event), role: String(role), name: String(name) });
  }
  return people;
}

// ==================== THE MENU IN THE SPREADSHEET ====================

/** Google runs this when the spreadsheet opens. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu("Volunteer page").addItem("Clear past events", "clearPastEvents").addToUi();
}

/** Asks first, then deletes the rows of events that are over. Sign-ups are not touched. */
function clearPastEvents() {
  const ui = SpreadsheetApp.getUi();
  const today = toDay_(new Date());
  const pastEvents = readEvents_().filter(function (event) {
    return event.day < today;
  });

  if (pastEvents.length === 0) {
    ui.alert("There are no past events to clear.");
    return;
  }

  const list = pastEvents
    .map(function (event) {
      return event.date + ": " + event.name;
    })
    .join("\n");
  const answer = ui.alert(
    "Remove these from the Events tab?",
    list + "\n\nWho volunteered stays in the Sign-ups tab.",
    ui.ButtonSet.OK_CANCEL,
  );
  if (answer !== ui.Button.OK) return;

  // Go from the bottom up, because deleting rows moves everything below them.
  pastEvents.reverse();
  for (const event of pastEvents) {
    const howMany = event.lastRow - event.firstRow + 1;
    getTab_(EVENTS_TAB).deleteRows(event.firstRow, howMany);
  }
}

// ==================== SMALL HELPERS ====================

function getTab_(name) {
  const tab = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (tab === null) throw new Error('There is no tab named "' + name + '".');
  return tab;
}

/** Set in the spreadsheet under File > Settings. */
function getTimeZone_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
}

function formatDate_(date, pattern) {
  return Utilities.formatDate(date, getTimeZone_(), pattern);
}

/** A date as text, like 2027-01-09. */
function toDay_(date) {
  return formatDate_(date, "yyyy-MM-dd");
}

/** 15 minutes early for "1:00 PM" is "12:45 PM". Blank if either one is missing. */
function arrivalTime_(startTime, minutesEarly) {
  let tidy = startTime.toUpperCase().replace("AM", " AM").replace("PM", " PM"); // 1PM becomes 1 PM
  if (!tidy.includes(":")) tidy = tidy.replace(" ", ":00 "); // 1 PM becomes 1:00 PM
  const time = new Date("January 1, 2000 " + tidy); // the day does not matter
  if (startTime === "" || minutesEarly === "" || isNaN(time)) return "";

  time.setMinutes(time.getMinutes() - Number(minutesEarly));
  return Utilities.formatDate(time, Session.getScriptTimeZone(), "h:mm a");
}

/**
 * Trims what people type to 100 letters. Also removes symbols like = from the start,
 * because the spreadsheet would treat the text as a formula.
 */
function cleanText_(text) {
  return String(text || "")
    .trim()
    .replace(/^[=+\-@']+/, "")
    .trim()
    .slice(0, 100);
}
