# Volunteer Sign-Up

A free sign-up page that runs off a Google Sheet. We put our events in the sheet, and volunteers open a link, tap an event, pick a role, and add their name. They don't need an account, and there are no ads.

## How it works

Everything lives in the Google Sheet: the events, templates, settings, and who signed up. The code is attached to the sheet too, under Extensions > Apps Script. There are four files:

- `Code.gs` reads the sheet and saves sign-ups to it.
- `Index.html` is the bare page. It pulls in the next two.
- `Style.html` is how the page looks (CSS).
- `Script.html` is what the page shows and does (JavaScript).

Style and Script end in `.html` because Apps Script won't take `.css` or `.js` files.

## Making changes

You can change the events, roles, page title, logo, colors, and contact email right in the sheet. The Start Here tab explains how. Refresh the page and you'll see them.

For anything else, like the fonts or the words on the buttons, you have to change the code. **This folder is just a copy, so editing these files won't change the page.** Here's how to do it:

1. In the sheet, go to Extensions > Apps Script, make your change, and save.
2. Try it out before anyone else sees it. Go to Deploy > Test deployments and open the link. It uses the real sheet, so delete your test sign-ups when you're done.
3. When it looks good, publish it. Go to Deploy > Manage deployments, click the pencil icon, change Version to New version, and click Deploy. The link stays the same.
4. Copy the file you changed back into this folder so they match.

If you break something, do step 3 again but pick the last version that worked.

## When someone can't make it

People can take themselves off. They go to "See or change your sign-ups" at the top of the page and type in the email they signed up with. Their row stays in the sheet, but it's marked Cancelled.

That only works if they gave us an email, so it's best to leave "Ask for email" in Settings on Required. If it's Optional and they skipped it, or if it's Off, the page tells them to contact us instead.

## Emails are private

Names show up on the page, but emails never do. They're only in the sheet, so only share the sheet with organizers.

An email isn't a password though. If you know someone's email, you could look up their sign-ups and cancel them. If that ever happens, change their Status in the Sign-ups tab back to Coming.

## The link

Always share raleighcommunitykickstand.org/sign-up, not the script.google.com link. That's `sign-up.html` in the main folder of this repo, and it shows the app inside our own site. If the app ever gets a new link, change it in the `<iframe>` in that file. It's only in there once.

## Using it for your own group

[Make a copy of the template](https://docs.google.com/spreadsheets/d/1zFt9tclFPPuezfCkEeTz8XBeA7VGshqIvO2q_oPOdhE/copy) and follow the setup steps in its Start Here tab. The code comes with it.
