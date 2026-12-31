/**
 * VOLUNTEER SIGN-UP: THE SHEET SIDE
 *
 * This file reads the Google Sheet and saves sign-ups to it.
 *
 * The other three files make the page that volunteers see:
 *   Index.html    the bare page
 *   Style.html    how it looks
 *   Script.html   what it shows and does
 *
 * Script.html calls getPageData() when the page opens. Then it calls signUp(),
 * findSignUps(), or cancelSignUp(), depending on what the person does.
 *
 * Want to add something to every event? Change readEvents_() here and showEvent() in Script.html.
 * Want to add a column to every role? Change readRole_() here and showRole() in Script.html.
 *
 * Your changes won't show up on the page until you publish them:
 * Deploy > Manage deployments > pencil icon > Version: New version > Deploy.
 *
 * If a function's name ends in _, volunteers' browsers can't call it. It only works from the code here.
 *
 * The next line limits the script to this one sheet, so don't delete it.
 * @OnlyCurrentDoc
 */

// The tab names. If you rename a tab in the sheet, change it here too.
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
  page.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // so you can embed it in a website
  return page;
}

/** Index.html uses this to pull in Style.html and Script.html. */
function include_(fileName) {
  return HtmlService.createHtmlOutputFromFile(fileName).getContent();
}

/** Gets everything the page needs: the settings, the events, and who signed up. Emails are left out on purpose. */
function getPageData() {
  const settings = readSettings_();
  const daysToShow = Number(settings["days to show"]) || 60;

  const firstDay = new Date();
  const lastDay = new Date();
  lastDay.setDate(lastDay.getDate() + daysToShow);

  // Days look like 2027-01-09, so sorting them as text also puts them in date order.
  const events = readEvents_().filter(function (event) {
    return event.day >= toDay_(firstDay) && event.day <= toDay_(lastDay);
  });
  events.sort(function (a, b) {
    return a.day.localeCompare(b.day);
  });

  // Add everyone's name to the role they signed up for.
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

// ==================== SIGNING UP, LOOKING UP, AND CANCELLING ====================

/**
 * Signs someone up. The page sends over the event, the role, and what they typed in.
 * Sends back { error: 'message' } or { saved: 'their name' }, plus the latest events for the page.
 */
function signUp(day, eventName, roleName, typedName, typedEmail) {
  const name = cleanText_(typedName);
  const email = cleanText_(typedEmail);
  const emailIsRequired = readSettings_()["ask for email"].toLowerCase() === "required";

  if (name === "") return { error: "Please type your name." };
  if (email === "" && emailIsRequired) return { error: "Please add your email." };
  // This just checks that it looks like something@something.something with no spaces
  if (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { error: "That email doesn't look right. Double-check it and try again." };

  // Only do one sign-up at a time, so two people can't grab the same last spot.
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

    const maximum = role.hasMaximum ? role.maximum : 200; // 200 is just there to stop spam
    if (role.people.length >= maximum) return { error: "Someone just took the last spot.", page: page };

    const namesTaken = role.people.map(function (person) {
      return person.toLowerCase();
    });
    if (namesTaken.includes(name.toLowerCase())) {
      return {
        error: "Someone with that name already signed up for this role. Try adding another letter of your last name.",
        page: page,
      };
    }

    const eventDate = Utilities.parseDate(day, getTimeZone_(), "yyyy-MM-dd");
    getTab_(SIGNUPS_TAB).appendRow([eventDate, eventName, roleName, name, email, new Date(), "Coming"]);
    SpreadsheetApp.flush(); // make sure it saved before reading the sheet again
    return { saved: name, page: getPageData() };
  } finally {
    lock.releaseLock();
  }
}

/** Looks up someone's upcoming sign-ups by email. Sends back { error: 'message' } or { signUps: [...] }. */
function findSignUps(typedEmail) {
  const email = cleanText_(typedEmail);
  if (email === "") return { error: "Please type your email." };

  const page = getPageData();
  const signUps = signUpsFor_(email, page.events);
  if (signUps.length === 0) {
    return {
      error: "We couldn't find any upcoming sign-ups for that email. Double-check it or try another one.",
      page: page,
    };
  }
  return { signUps: signUps, page: page };
}

/**
 * Takes someone off a role. The email has to match the one they signed up with.
 * It marks their row Cancelled instead of deleting it, so you still have a record.
 * Sends back { error: 'message' } or { saved: 'their name' }, plus the latest events and their other sign-ups.
 */
function cancelSignUp(day, eventName, roleName, name, typedEmail) {
  const email = cleanText_(typedEmail);
  if (email === "") return { error: "Please type your email." };

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const match = readSignUps_().find(function (person) {
      return (
        person.day === day &&
        person.event === eventName &&
        person.role === roleName &&
        person.name === name &&
        isSameEmail_(person.email, email)
      );
    });
    if (match) {
      getTab_(SIGNUPS_TAB).getRange(match.rowNumber, STATUS_COLUMN).setValue("Cancelled");
      SpreadsheetApp.flush(); // make sure it saved before reading the sheet again
    }

    const page = getPageData();
    const signUps = signUpsFor_(email, page.events);
    if (!match) return { error: "You're already off the list for that one.", page: page, signUps: signUps };
    return { saved: name, page: page, signUps: signUps };
  } finally {
    lock.releaseLock();
  }
}

/** Goes through these events and lists what this email is signed up for. */
function signUpsFor_(email, events) {
  const theirs = readSignUps_().filter(function (person) {
    return isSameEmail_(person.email, email);
  });

  const signUps = [];
  for (const event of events) {
    for (const person of theirs) {
      if (person.day === event.day && person.event === event.name) {
        signUps.push({
          day: event.day,
          date: event.date,
          startTime: event.startTime,
          endTime: event.endTime,
          event: event.name,
          role: person.role,
          name: person.name,
        });
      }
    }
  }
  return signUps;
}

// ==================== READING THE SHEET ====================

/** Reads the Settings tab, so you can look things up like settings['page title']. */
function readSettings_() {
  const settings = { "ask for email": "Required" }; // in case that row gets deleted
  const rows = getTab_(SETTINGS_TAB).getDataRange().getDisplayValues();
  for (const row of rows) {
    const label = row[0].trim().toLowerCase();
    settings[label] = row[1].trim();
  }
  return settings;
}

/**
 * Reads the Events tab from top to bottom, using the labels in column A:
 *   "Event name" starts a new event.
 *   "Date", "Location", and so on fill in that event.
 *   "Role" is the row of headings, and every row after that is a role.
 * It skips blank rows and any event that doesn't have a name or a date.
 */
function readEvents_() {
  const cells = getTab_(EVENTS_TAB).getDataRange();
  const text = cells.getDisplayValues(); // what you see in the sheet
  const values = cells.getValues(); // what Google actually stores, which we need for dates

  const events = [];
  let event = null; // the event we're on
  let headings = null; // the headings from its "Role" row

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

    if (event === null) continue; // skip any notes above the first event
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

/** Reads one role. It finds columns by their heading, so you can move them around, but Role has to stay first. */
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
    minimum: Number(read("minimum")) || (isRequired ? 1 : 0), // a required role always needs at least 1
    maximum: Number(read("maximum")) || 0,
    hasMaximum: read("maximum") !== "", // blank means no limit
    arriveAt: arrivalTime_(startTime, read("arrive")),
    people: [], // getPageData() fills this in
  };
}

/** Gets everyone who's signed up and hasn't cancelled. This has emails in it, so never send it to the page. */
function readSignUps_() {
  const rows = getTab_(SIGNUPS_TAB).getDataRange().getValues();
  const people = [];
  for (let i = 1; i < rows.length; i++) {
    // start at 1 to skip the headings
    const [date, event, role, name, email, signedUp, status] = rows[i];
    if (!(date instanceof Date) || name === "" || status === "Cancelled") continue;
    people.push({
      rowNumber: i + 1,
      day: toDay_(date),
      event: String(event),
      role: String(role),
      name: String(name),
      email: String(email).trim(),
    });
  }
  return people;
}

// ==================== THE MENU IN THE SHEET ====================

/** Google runs this when someone opens the sheet. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu("Volunteer page").addItem("Clear past events", "clearPastEvents").addToUi();
}

/** Deletes events that are over from the Events tab. It asks first, and it doesn't touch Sign-ups. */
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

  // Start from the bottom, since deleting rows moves everything below them up.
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

/** You can change this in the sheet under File > Settings. */
function getTimeZone_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
}

function formatDate_(date, pattern) {
  return Utilities.formatDate(date, getTimeZone_(), pattern);
}

/** Turns a date into text like 2027-01-09. */
function toDay_(date) {
  return formatDate_(date, "yyyy-MM-dd");
}

/** Figures out when to show up. 15 minutes early for "1:00 PM" is "12:45 PM". */
function arrivalTime_(startTime, minutesEarly) {
  let tidy = startTime.toUpperCase().replace("AM", " AM").replace("PM", " PM"); // 1PM becomes 1 PM
  if (!tidy.includes(":")) tidy = tidy.replace(" ", ":00 "); // 1 PM becomes 1:00 PM
  const time = new Date("January 1, 2000 " + tidy); // the day doesn't matter, we only need the time
  if (startTime === "" || minutesEarly === "" || isNaN(time)) return "";

  time.setMinutes(time.getMinutes() - Number(minutesEarly));
  return Utilities.formatDate(time, Session.getScriptTimeZone(), "h:mm a");
}

/** Ignores capital letters, since people type their email in different ways. */
function isSameEmail_(one, other) {
  return one.toLowerCase() === other.toLowerCase();
}

/**
 * Cleans up what people type. It cuts it off at 100 characters and removes symbols like =
 * from the start, so nobody can sneak a formula into the sheet.
 */
function cleanText_(text) {
  return String(text || "")
    .replace(/^[\s=+\-@']+/, "")
    .trim()
    .slice(0, 100);
}
