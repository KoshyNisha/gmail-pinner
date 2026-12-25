# Pin Emails for Gmail

A Chrome extension that lets you pin important emails in Gmail so they're always one click away, no matter how far down your inbox they drift.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/gjpogfppilgbjidkdekdgmkjjanbcocm?utm_source=item-share-cb)** · **[Privacy policy](https://docs.google.com/document/d/1XRVH5nGyUv5py_pO_wshFzq7xvhjyyOUdWyuZhROds4/edit?usp=sharing)**

![Pinned emails in a floating panel](store-assets/screenshot-1-floating-1280x800.png)

![Pinned emails in a bar above the inbox](store-assets/screenshot-2-bar-1280x800.png)

## Features

- **One-click pinning.** Hover over any email and click the pin icon. Click it again to unpin.
- **Two layouts.** Show your pins as a floating button that opens a panel, or as a bar above your inbox. Switch any time from the toolbar icon.
- **Multiple Google accounts.** Each account keeps its own pins, so they never get mixed up.
- **Syncs across devices.** Pins ride along with Chrome sync when you're signed in.
- **Looks like Gmail.** Icons, spacing, and colors follow Gmail's own design.
- **Private by design.** Everything stays in your browser. No servers, no analytics, no tracking.

![Choosing a layout from the toolbar popup](store-assets/screenshot-3-popup-1280x800.png)

## How it works

1. A content script runs on `mail.google.com` and adds a pin button to each email row.
2. When you pin an email, the extension saves its sender, subject, time, and Gmail's internal IDs to `chrome.storage.sync`, keyed by your account's email address.
3. Pinned emails appear in the floating panel or the bar. Clicking one opens the conversation.

It never reads message bodies, attachments, or contacts, and it makes no network requests of its own.

## Engineering notes

Gmail is a large single-page app whose markup I don't control, so most of the interesting work was making the extension behave well inside it.

**Working with a DOM I don't own.** Gmail re-renders constantly. The extension uses a single `MutationObserver` with a short debounce, pauses it while making its own changes to avoid feedback loops, and only looks at visible rows, because Gmail keeps hidden views of other folders in the page. An early version reordered Gmail's own rows to put pins at the top. That broke Gmail's click handling, so I moved the pinned list into separate UI that never touches Gmail's list.

**Gmail's URL IDs can't be computed.** The IDs Gmail uses in its address bar are opaque, and they differ from the thread IDs visible in the page. Links built from the page's IDs worked for some emails and silently failed for others, particularly long threads. The extension now learns each thread's real URL ID the first time it's opened, then reuses it. Until then it falls back to clicking the real row if it's on screen, then to a link built from the latest message ID, then to a Gmail search for the subject.

**Per-account isolation.** The `/u/0/` number in Gmail's URL changes depending on sign-in order, so it isn't a safe key. Pins are stored under the account's email address, read from the page.

**Trusted Types.** Gmail blocks `innerHTML`, so all UI is built with DOM methods and `textContent`, which also keeps email content from ever being interpreted as markup.

**Storage limits.** `chrome.storage.sync` caps each item at about 8 KB, so pins are limited to 20 per account. At the limit the extension refuses the new pin with a visible message, rather than silently deleting an old one.

## Install from source

1. Clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the project folder.
4. Open Gmail and hover over an email.

Set `DEBUG` to `true` at the top of `content.js` to see diagnostic logging in the console.

## Project structure

```
manifest.json     Manifest V3 configuration
content.js        Runs on Gmail: pin buttons, pinned list, storage, navigation
content.css       Styles for pin buttons, the bar, the floating panel
popup.html/js     Toolbar popup for choosing the layout
icons/            Extension icons
store-assets/     Screenshots and promo images
```

## Permissions

- `storage`: saves your pins and layout preference.
- Access to `https://mail.google.com/*`: needed to add pin buttons and show the pinned list. The extension doesn't request access to any other site.

## Known limitations

- It depends on some of Gmail's internal class names, which Google can change without notice.
- Pins are capped at 20 per account.
- Chrome only.

## Ideas for next

- Automated tests using a simulated Gmail page and a mocked `chrome` API
- Keyboard shortcut to open the pinned list
- Detect and clean up pins for emails that were deleted
- Support for other Chromium browsers

## Credits and legal

- The pin icon is from [Material Design Icons](https://fonts.google.com/icons), licensed under Apache 2.0.
- Pin Emails for Gmail is an independent project and isn't affiliated with or endorsed by Google. Gmail is a trademark of Google LLC.

## Author

Built by Nisha Koshy
https://github.com/KoshyNisha/
