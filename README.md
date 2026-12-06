# CM Kids school mailer (Mac)

This repo is the Mac's copy of `school-mailer/` from the QuizKerala repo. To update the Mac: `git pull`, then `pm2 restart school-mailer`. Never commit `.env` (it is ignored).

Everything is set up on the site, at **quiz.calecutech.com/admin/mailer**: campaigns (subject, message, files), which schools (government, aided, private, districts, Class 4 or 7), sender accounts and each account's daily limit. The dashboard there shows every mail: when, to which school, from which account, and the mail server's response.

This folder only sends. It asks the site for the next mails, sends them from your accounts, and reports each result back. Account passwords stay in `.env` on the Mac and never go to the site.

## Set up once

1. Install Node.js 18 or newer.
2. In this folder: `npm install`
3. Copy `.env.example` to `.env`. Fill in `MAILER_TOKEN` (the same text as MAILER_TOKEN in Vercel) and each account's email and Google app password.
4. On the site, add the same accounts under **Sender accounts**.
5. Check: `node mailer.js --check`

## Send

- `node mailer.js` keeps running: it sends what is waiting, then checks every minute. Start or pause a campaign on the site and the Mac follows. A test copy you ask for on the site goes out within a minute.
- `node mailer.js --once` sends what is waiting now and stops.

Each account stops at its daily limit (set on the site) and carries on by itself when the 24 hours roll over. If Google says a limit is reached, that account rests for an hour.

## Bcc campaigns (95 schools per mail)

Tick **Send as Bcc, 95 schools per mail** on a campaign and press Start once. The Mac then sends one mail To info@calecutech.com with 95 schools in Bcc, again and again until the list is done. Google takes at most 100 recipients in one mail sent this way, and each school counts towards the account's daily limit (about 20 mails a day; set the account's limit to about 1,900, since the To address is not counted). Schools are kept with others that have the same classes, so each mail gets the right letter and files. The letter is general ("Dear Sir/Madam", "your school"), and the unsubscribe link asks the school for its email.

This needs the updated mailer: `git pull`, then `pm2 restart school-mailer`. An older one is given no Bcc mails, and the site says so.

## Mails sent with the old mailer

To make sure schools that already got the booklet mail are not mailed again, tell the site about the old log once:

`node mailer.js --import ../mailer/sent-log-booklets.json --campaign <campaign id> --account info@calecutech.com`

The campaign id is the last part of the campaign's address on the site.

## Two accounts at once

Put both accounts in `.env` (`ACCOUNT_1_…` and `ACCOUNT_2_…`) and add both under **Sender accounts** on the site. In a campaign, set **Send from** to **All accounts (take turns)**. Both accounts then send at the same time, each school goes to only one of them, and each stops at its own daily limit. Two accounts finish in about half the time.

## Keep it running with pm2

pm2 runs the mailer in the background, restarts it if it stops, and starts it again after the Mac restarts.

1. `npm install -g pm2`
2. In this folder: `pm2 start ecosystem.config.js`
3. `pm2 save`
4. `pm2 startup`, then copy and run the `sudo …` line it prints (once).

- See what it is doing: `pm2 logs school-mailer`
- Stop / start: `pm2 stop school-mailer` / `pm2 start school-mailer`
- After updating the code (`git pull`): `pm2 restart school-mailer`

The site shows at the top of **Admin → Mac mailer** whether the Mac mailer is running (it checks in every minute), and warns when you start a campaign or ask for a test while it is not. Keep the Mac from sleeping while it sends (System Settings → Battery/Energy → prevent automatic sleeping), or run `pm2 start ecosystem.config.js` under `caffeinate -s`.
