# Volunteer Sign-Up

A free sign-up page that runs on a Google Sheet. Organizers type events into the sheet. Volunteers open a link, pick a role and add their name.

## How it fits together

1. Events, templates, settings and sign-ups all live in the **Google Sheet**.
2. **Code.gs** reads the sheet and saves sign-ups to it.
3. **Index.html**, **Style.html** and **Script.html** together make the page volunteers see.

| File          | What it does                                   |
| ------------- | ---------------------------------------------- |
| `Code.gs`     | Reads the sheet, saves sign-ups, adds the menu |
| `Index.html`  | The bare page. Brings in the two files below   |
| `Style.html`  | How it looks: colors, fonts, spacing (CSS)     |
| `Script.html` | What it shows and does (JavaScript)            |

Style and Script end in `.html` because Apps Script does not allow `.css` or `.js` files.

## Where to change things

| To change                                 | Go to                   |
| ----------------------------------------- | ----------------------- |
| Events, roles, dates                      | Sheet, **Events** tab   |
| Page title, welcome message, logo, colors | Sheet, **Settings** tab |
| Fonts, spacing, the red and teal          | `Style.html`            |
| Labels, buttons, the sign-up form         | `Script.html`           |
| What gets read from the sheet or saved    | `Code.gs`               |

Changes in the sheet show up when the page is refreshed. Changes to the code have to be published.

## Changing the code

The live code is in the Google Sheet. **This folder is only a copy, so editing it does not change the page.**

1. In the sheet, open **Extensions > Apps Script**, make the change and save.
2. Try it: **Deploy > Test deployments**, and open the link.
3. Publish it: **Deploy > Manage deployments > pencil > Version: New version > Deploy**. The link stays the same.
4. Copy the changed file back into this folder.

## The web address

raleighcommunitykickstand.org/sign-up sends people to the page. That comes from `sign-up.html` at the top level of this repo. If the page ever gets a new link, replace it in both places in that file.

## Using it for another group

1. [Make a copy of the template](https://docs.google.com/spreadsheets/d/1zFt9tclFPPuezfCkEeTz8XBeA7VGshqIvO2q_oPOdhE/copy). The code comes with it.
2. Follow "Setting it up for a new group" in its **Start Here** tab.

## Privacy

Volunteers' names show on the page. Their emails never do. Those stay in the sheet, so share the sheet only with organizers.
