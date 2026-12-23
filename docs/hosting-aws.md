# Hosting Battle Review on AWS

This guide puts the site on AWS Amplify Hosting at `https://rotomreview.app`. The domain is registered at IONOS, and
its DNS is served by Amazon Route 53.

When you're done:

- Every push to `main` builds, tests and deploys the site on its own.
- The site has HTTPS on your domain. AWS issues and renews the certificate.
- Sign-in works for anyone: Google, plus email links sent from your own domain.

## Why Amplify, and why Route 53

**Amplify Hosting** connects to the GitHub repo, runs `amplify.yml` (already in the repo), and serves `dist/` through
CloudFront. The other way, an S3 bucket plus CloudFront plus an ACM certificate plus a GitHub Actions deploy job, gives
the same result with four things to wire up instead of one. You can move to it later if you need its extra control.

**Route 53** because the site lives on the bare domain (`rotomreview.app`, not a subdomain). A bare domain can't use a
CNAME, so Amplify needs an ALIAS-type record, which IONOS doesn't offer. A redirect at IONOS isn't a good fallback
either: every `.app` domain is HTTPS-only in browsers, so the redirect itself would need a certificate. With the DNS in
Route 53, Amplify sets up the bare domain, `www` and the certificate on its own. The domain stays registered at IONOS;
only its name servers change.

**Cost.** Amplify charges about $0.01 per build minute, $0.023 per GB-month stored and $0.15 per GB served. A build
takes about two minutes and the site is under 2 MB, so expect pennies a month at this traffic. The Route 53 hosted
zone is $0.50 a month. Check the [pricing page](https://aws.amazon.com/amplify/pricing/) for your region. SES email
costs about $0.10 per 1,000 emails. To be safe, set an AWS Budget alert at about $5 a month (Billing → Budgets).

## Decide first

1. **Public or invite-only.** Engine ratings aren't validated yet; the pages already say so.
   - Invite-only: leave the Google consent screen in **Testing** and add each tester's Google address as a test
     user (step 6). Also turn off email sign-ups (step 7), since anyone can request an email link.
   - Public: publish the consent screen (step 6) and set up email (step 7).

The contact address is already chosen: [public/privacy.html](../public/privacy.html) lists `help@rotomreview.app`,
which forwards to a personal inbox through IONOS email forwarding. Keep that forward working (see step 3).

---

## 1. Get the repo ready

1. Read [public/privacy.html](../public/privacy.html) through. The build refuses to deploy if it still contains a
   `REPLACE-WITH-CONTACT-EMAIL` placeholder.
2. Merge the hosting branch to `main`. Amplify will deploy whatever is on `main`.

## 2. Create the Amplify app

You can use the same AWS account as your other project; Amplify apps are independent of each other.

1. In the AWS console, open **AWS Amplify**. Pick a region at the top right (any region works; the site is served
   worldwide through CloudFront).
2. Choose **Create new app** → **GitHub** → **Next**. Authorise the AWS Amplify GitHub app. When it asks for access,
   grant only this repository rather than all of them.
3. Pick the repository and the `main` branch → **Next**.
4. On **App settings**, check that Amplify found `amplify.yml` ("We detected a build specification file").
5. Open **Advanced settings** → **Environment variables** and add the two values from your `.env.local`:

   | Variable | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | `https://crgeynzoenkysmssaavl.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_...` key |

   Never add the secret or service-role key. Everything with a `VITE_` prefix ends up in the browser.
6. **Next** → **Save and deploy**. The build takes a couple of minutes. If it fails, open the build log. The first
   lines name a missing environment variable or the privacy placeholder.
7. Open the `https://main.<id>.amplifyapp.com` link. The site should load and analyse a pasted log. Sign-in will fail
   until steps 4-6 are done, because Supabase and Google don't know this address yet. That's expected.

`customHttp.yml` in the repo adds security headers: HTTPS only, no framing by other sites, no MIME sniffing. It also
lets browsers keep the files in `/assets` for a year: their names carry a hash of their content, so a changed file gets
a new name. `index.html` keeps Amplify's default and is checked on every visit, so a deploy reaches everyone at once.
Amplify reads the file on each deploy.

## 3. Connect rotomreview.app

### In Amplify

1. In the app, open **Hosting → Custom domains → Add domain**.
2. Enter `rotomreview.app`. Amplify notices it isn't a Route 53 domain. Choose **Create hosted zone on Route 53**
   → **Configure domain**. (Don't use **Register domains** in Route 53: the domain is already yours at IONOS.)
3. In the subdomain list, keep both entries on the `main` branch: the root (`rotomreview.app`) and `www`. Set `www` to
   redirect to the root, so everyone signs in on one address. Supabase only allow-lists the root.
4. Leave the certificate as the **Amplify managed certificate** → **Add domain**.

Amplify creates the hosted zone and shows its **four name servers**. You'll find them again later in Route 53 →
**Hosted zones** → `rotomreview.app`, in the **Hosted zone details** panel or the **NS** record.

### In Route 53: copy the records you still need

Before you switch name servers, copy over anything the domain uses at IONOS. Otherwise it stops working the moment
the switch takes effect. List the current records from your Mac:

```sh
dig +short MX rotomreview.app
dig +short TXT rotomreview.app
```

For `rotomreview.app` these are IONOS's mail servers (they carry the `help@` forward) and its SPF record. In Route 53
→ **Hosted zones** → `rotomreview.app` → **Create record**, add:

| Record name | Type | TTL | Value |
| --- | --- | --- | --- |
| *(blank: the root)* | MX | 3600 | `10 mx00.ionos.com` and `10 mx01.ionos.com`, one per line, in one record |
| *(blank: the root)* | TXT | 3600 | `"v=spf1 include:_spf-us.ionos.com ~all"` |

A domain can have only one SPF record. Anything else that needs a TXT on the root later (Google's domain proof, for
example) goes into this same record as another line.

Leave the NS and SOA records that Route 53 made alone.

### In IONOS: switch the name servers

1. Before you switch, check that DNSSEC is off. `dig +short DS rotomreview.app` should print nothing. If it prints
   anything, turn DNSSEC off at IONOS first, or the domain stops resolving after the switch.
2. **Menu → Domains & SSL** → `rotomreview.app` → **Name Server** → **Use custom name servers**.
3. Enter the four Route 53 name servers (`ns-….awsdns-….com`, `.net`, `.org`, `.co.uk`). Drop a trailing dot if IONOS
   rejects it. Save, and accept the warning that IONOS's own DNS records will no longer be used.

### Wait for it

The `.app` registry usually picks up the new name servers within a few hours; caches can hold the old ones for a few
hours more. After that, Amplify moves through *SSL creation → SSL configuration → Domain activation → Available* by
itself. Amplify writes its certificate-check and site records into the hosted zone on its own; you don't add any. To
check from your Mac:

```sh
dig +short NS rotomreview.app              # should print the four awsdns servers
dig +short MX rotomreview.app              # should still print the two ionos.com servers
dig +short rotomreview.app                 # should print addresses once Amplify is done
```

When Amplify says **Available**, open `https://rotomreview.app`.

## 4. Tell Supabase about the new address

Sign-in sends people back to `site_url` or to an address in `additional_redirect_urls`. Anything else is refused.

1. [supabase/config.toml](../supabase/config.toml) already has the live address (committed with the hosting
   branch):

   ```toml
   site_url = "https://rotomreview.app"
   additional_redirect_urls = ["https://rotomreview.app/**", "http://localhost:5173/**", "http://127.0.0.1:5173/**"]
   ```

   The localhost entries keep `npm run dev` able to sign in. `www` isn't listed because it redirects to the root.
2. Push it to the Supabase project. The push sends the whole auth config, including two secrets it reads from your
   shell: the Google client secret, and the SES SMTP username and password from step 7 (the repo already has the SES
   settings). Push with [scripts/supabase-config-push.sh](../scripts/supabase-config-push.sh), which refuses to run
   unless all three are set. A plain `supabase config push` without them would overwrite the live values and break
   Google sign-in or the sign-in emails.

   ```sh
   export SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET='GOCSPX-...'   # the OAuth client's page in Google Cloud
   export SUPABASE_AUTH_EMAIL_SMTP_USER='AKIA...'            # SES SMTP credentials .csv (step 7c)
   export SUPABASE_AUTH_EMAIL_SMTP_PASS='...'
   scripts/supabase-config-push.sh
   ```

   Setting up from scratch, with no SES yet? Do step 7 first, so you have the SMTP credentials before this push.
3. **Read the diff before you confirm.** It should change only `site_url` and `additional_redirect_urls`. If it shows
   anything else (the Google secret, MFA, email settings), answer no and find out why first.

## 5. Tell Google about the new address

In [Google Cloud console](https://console.cloud.google.com/), pick the project that holds the OAuth client:

1. **APIs & Services → Credentials** → your OAuth 2.0 client:
   - **Authorized JavaScript origins:** add `https://rotomreview.app`.
   - **Authorized redirect URIs:** leave it as `https://crgeynzoenkysmssaavl.supabase.co/auth/v1/callback`. Google
     sends people to Supabase, not to your site.
   - Save. Changes can take a few minutes to apply.
2. **Google Auth Platform → Branding:**
   - App name: `Battle Review`; user support email: your address.
   - App home page: `https://rotomreview.app`.
   - Privacy policy: `https://rotomreview.app/privacy.html`.
   - **Authorized domains:** add `rotomreview.app`. Google may ask you to prove you own it in Google Search Console. That
     takes one TXT value on the root: in Route 53, edit the existing root TXT record and add Search Console's value
     as a second line under the SPF line. Don't create a second TXT record for the root.
   - Leave the logo empty unless you need it. Adding a logo triggers Google's brand review.

## 6. Open sign-in to everyone (or keep it invite-only)

In **Google Auth Platform → Audience**:

- **Invite-only:** leave *Publishing status* on **Testing**. Under **Test users**, add each tester's Google address
  (up to 100). Anyone else gets an "access blocked" page.
- **Public:** choose **Publish app** → confirm. The app asks only for email, profile and openid, so Google shouldn't
  need to review the scopes. If the dashboard asks for verification anyway, follow its checklist; it usually needs
  only the branding and the domain proof from step 5.

The Google sign-in screen will say "to continue to crgeynzoenkysmssaavl.supabase.co". Showing your own domain there
needs Supabase's custom-domain add-on, which is paid. It's cosmetic, so leave it for now.

## 7. Email sign-in links (Amazon SES)

Supabase's built-in sender allows only 2 emails an hour across the whole project, which locked you out once. Since
you're on AWS already, send through Amazon SES. Or skip this whole step and turn email sign-in off. Either way,
pick one before you share the site.

### 7a. Verify your domain in SES

1. Open **Amazon SES** in **US East (N. Virginia) `us-east-1`**, the region `supabase/config.toml` sends through.
   Identities and SMTP credentials only work in the region they were made in.
2. **Configuration → Identities → Create identity → Domain** → `rotomreview.app`.
3. Leave **Easy DKIM** on, with RSA 2048. Create it. SES lists **three CNAME records**.
4. Add all three to the Route 53 hosted zone. If SES offers **Publish DNS records to Route 53**, use it; otherwise
   create each CNAME by hand with the name SES shows.
5. Add a DMARC record in Route 53 as well, so mail from the domain is less likely to land in spam:
   TXT, host name `_dmarc`, value `v=DMARC1; p=none;`.
6. Wait until the identity shows **Verified** (usually under an hour).

### 7b. Leave the SES sandbox

A new SES account can only send to addresses you've verified yourself. That's fine for a test with your own
address, but not for other players.

1. In SES, open **Account dashboard → Request production access**.
2. Mail type: **Transactional**. Website: `https://rotomreview.app`. Describe the use plainly: "One-time sign-in
   links that users request themselves on the site. Low volume, no marketing, no lists. Bounces and complaints are
   handled by SES's default suppression list."
3. AWS usually answers within a day. If it asks questions, answer them; a vague request is the usual reason for a
   refusal.

### 7c. Create SMTP credentials

1. In SES, in the same region as the domain identity (`us-east-1`), open **SMTP settings** in the left menu. It's its
   own item. Don't use **Mail Manager**: that's a separate product for receiving mail, its endpoints
   (`….mail-manager-smtp.amazonaws.com`) can't send these emails, and they're billed for as long as they exist.
2. Choose **Create SMTP credentials** → **Create user**. This creates an IAM user that can only send email.
3. Download the .csv; the password is shown only once. Use its **SMTP user name** (`AKIA…`, 20 characters) and
   **SMTP password** (about 44 characters). A normal IAM secret access key won't work, and neither will credentials
   made in another region: SES answers both with `535 Authentication Credentials Invalid`.
4. The **SMTP endpoint** is `email-smtp.us-east-1.amazonaws.com`.

### 7d. Point Supabase at SES

1. In the Supabase dashboard, open **Authentication → Emails → SMTP Settings** → turn on **Enable Custom SMTP**:

   | Field | Value |
   | --- | --- |
   | Sender email | `noreply@rotomreview.app` (any address at the verified domain) |
   | Sender name | `Battle Review` |
   | Host | `email-smtp.us-east-1.amazonaws.com` |
   | Port | `587` |
   | Username / Password | the SES SMTP credentials |

2. Save. Then open **Authentication → Rate Limits** and set the email limit. Custom SMTP lifts the cap of 2 per hour;
   about 30 per hour is plenty to start.
3. Test it: sign out on the site and request an email link once. If it fails, **Logs → Auth** in the Supabase
   dashboard has the SMTP error (`535` means the username or password; `554 … not verified` means the SES identity
   isn't **Verified** yet).
4. Mirror it in `supabase/config.toml`, or a later `supabase config push` may turn SMTP off again. Both are already
   in the repo: the `[auth.email.smtp]` block below, and `email_sent = 30` under `[auth.rate_limit]` (left at 2, a push
   would put the cap back):

   ```toml
   [auth.email.smtp]
   enabled = true
   host = "email-smtp.us-east-1.amazonaws.com"
   port = 587
   user = "env(SUPABASE_AUTH_EMAIL_SMTP_USER)"
   pass = "env(SUPABASE_AUTH_EMAIL_SMTP_PASS)"
   admin_email = "noreply@rotomreview.app"
   sender_name = "Battle Review"
   ```

   From now on, push config only with the script, with the two SMTP variables and the Google secret exported (as in
   step 4). It refuses to push if any of them is missing:

   ```sh
   export SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET='GOCSPX-...'
   export SUPABASE_AUTH_EMAIL_SMTP_USER='AKIA...'
   export SUPABASE_AUTH_EMAIL_SMTP_PASS='...'
   scripts/supabase-config-push.sh
   ```

   Check the diff each time.
5. [public/privacy.html](../public/privacy.html) says sign-in emails go out through Amazon Web Services. If you turn
   SES off again, change that line back to Supabase.

### Or: no email sign-in

For an invite-only site with Google only, turn off **Authentication → Sign In / Providers → Email** in Supabase, and
mirror that in `config.toml` (`[auth.email] enable_signup = false`). The sign-in page will still show the email form
until the app is changed to hide it, so ask for that change if you take this route.

## 8. Check it works

Use a private browser window, so you start with no saved sign-in:

- [ ] `https://rotomreview.app` loads, with a padlock (valid certificate), and `https://www.rotomreview.app` redirects to it.
- [ ] **Continue with Google** signs you in and returns you to the site, not to localhost.
- [ ] An email sign-in link arrives (check spam the first time) and signs you in.
- [ ] Paste a log, save it, then reload on your phone after signing in there: the game is in your library.
- [ ] The **Privacy policy** link on the sign-in page opens and shows your contact address.
- [ ] `curl -sI https://rotomreview.app | grep -i -E 'strict-transport|x-frame'` shows both headers.
- [ ] A file under `/assets` is cached for a year and keeps the security headers, while the page itself isn't cached:
      `js=$(curl -s https://rotomreview.app | grep -oE '/assets/[^"]+\.js' | head -1); curl -sI https://rotomreview.app$js | grep -i -E 'cache-control|strict-transport|x-frame'`
      shows `max-age=31536000, immutable` and both security headers, and `curl -sI https://rotomreview.app | grep -i cache-control`
      still shows `max-age=0`.
- [ ] A friend's Google account (if public), or a listed tester (if invite-only), can sign in. Someone not listed
      sees Google's "access blocked" page.

## Day to day

- **Deploys:** push to `main`. The build runs the tests, and a failing test stops the deploy.
- **Rollback:** Amplify → the branch → pick an earlier deployment → **Redeploy this version**.
- **Branch previews:** Amplify can give every branch its own URL, but sign-in won't work on those until each URL is
  added to Supabase's redirect list. Leave previews off for now.
- **Database changes go live when they merge.** The Supabase GitHub integration (the **Supabase Preview** check on
  pull requests) applies every new file in `supabase/migrations/` to the live database as soon as its pull request
  merges to `main`. There's no separate step, and nothing to stop it once merged, so treat merging a migration as
  deploying it:
  - Read a migration before merging it, above all one that drops or rewrites tables, columns or rows.
  - Never edit a migration that's already live: the live database won't run it again. Add a new one instead.
  - Run the access checks locally first if it touches the training pool (below). CI runs them too.
  - A new migration's version (the number in its file name) must be later than every one already applied, or it is
    refused. `supabase migration new <name>` picks the current time, which is right, unless an existing file has a
    later, future-dated version.
  - To see what's applied: `supabase migration list` (local and live, side by side). A manual `supabase db push` after
    a merge says "Remote database is up to date", which is expected.
- **Supabase free plan:** Free projects pause after about 7 days of low database activity, and have no automatic
  backups. [.github/workflows/supabase-keep-alive.yml](../.github/workflows/supabase-keep-alive.yml) calls the
  database once a day to keep it awake; if a run fails, GitHub emails you, and a paused project comes back with
  **Resume project** in the dashboard (possible for up to a year). Move to Pro (never paused, daily backups) once
  players rely on the site.

  To switch the keep-alive on (once):
  1. Its function (`20261129120000_keep_alive.sql`) is already on the live database: it went live with its pull
     request.
  2. Add two repository secrets (GitHub → Settings → Secrets and variables → Actions), named `SUPABASE_URL` and
     `SUPABASE_PUBLISHABLE_KEY`, with the values of `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from
     `.env.local`. Never the secret key.
  3. With the workflow on `main`, run it once: Actions → **Supabase keep-alive** → **Run workflow**. The log should end
     with `HTTP 200` and a timestamp.

  GitHub switches off scheduled workflows in public repos after 60 days with no commits, and emails you when it does;
  switch it back on from the Actions tab.

  **The training pool** (docs/training-pool-plan.md):
  1. Its tables (`20261129120100_training_pool.sql`) went live when PR #19 merged. `supabase migration list` shows
     it under both Local and Remote.
  2. Make yourself an admin. In the Supabase dashboard → SQL Editor, run (with your sign-in email):

     ```sql
     insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
     ```

     Admins can read every shared game and set its status, so add only people you trust. Remove one with
     `delete from public.admins where user_id = '…';`. An account that labeled gold turns can't be deleted (the
     answer key would go with it): first move its gold labels to another admin with
     `update public.gold_labels set labeled_by = '<other admin>' where labeled_by = '…';`. To take a gold game out of
     calibration, set `active = false`; one that players have answered can't be deleted.
  3. A migration that's live is never edited: a change to the pool is a new migration. Before merging one, run the
     access checks locally: `supabase db start` (or `supabase db reset --local` after a change), then
     `scripts/check-pool-rls.sh`. They also run on every pull request that changes `supabase/`.
  4. Switch on the checker job ([.github/workflows/pool-check.yml](../.github/workflows/pool-check.yml)), which
     sets tiers and approves, holds or rejects shared games every hour. Its columns
     (`20261129120200_pool_check.sql`) went live when PR #23 merged. Then:
     1. In the Supabase dashboard → Project Settings → **API Keys** → **Secret keys**, create a secret key named
        `pool-check`. It bypasses row-level security: never put it in `.env.local`, Amplify or the site.
     2. Add it as a repository secret named `SUPABASE_SECRET_KEY` (GitHub → Settings → Secrets and variables →
        Actions). `SUPABASE_URL` is already there from the keep-alive.
     3. Run it once by hand with **Dry run** ticked: Actions → **Training pool check** → **Run workflow**. The log
        lists the tiers and what it would decide, and writes nothing. Then run it without Dry run, or wait for the
        hour.

     If the key leaks, delete it in the same dashboard page (that stops it at once), create a new one and update
     the secret. To run the job from your own machine:
     `SUPABASE_URL=… SUPABASE_SECRET_KEY=… npx tsx scripts/pool-check.ts --dry-run`.

     The job leaves alone a game an admin decided: any change an admin makes to it through the site (the queue at
     `/admin/pool`) marks it `decided_by = 'admin'`. **Hand back to the check** there (status `pending`) undoes that. The SQL Editor has no
     signed-in user, so there set both yourself: `update public.pool_games set status = 'approved', reason = '…',
     decided_by = 'admin' where id = '…';` (or `status = 'pending', decided_by = 'job'` to hand it back).

  **The hand-check** (`/handcheck`): players rate chosen turns blind, then say whether they agree with the engine.
  Its tables are in `20261223120000_handcheck.sql`. To start a set:
  1. Make its turns.json: `npx tsx scripts/mistake-handcheck-data.ts <handcheck-items.json> <prepared dir> [set name]` (the
     fullbench logs stay out of the repo; the file is written to `mistake-handcheck/turns.json`, which git ignores).
  2. Signed in as an admin, open `/handcheck` and choose the file. It's added at once, turns and logs, to the
     database, and the page shows the link to send to players. The set takes its name from the file (the script's third
     argument) or the day; choosing the same file again keeps the set and its answers.
  3. Send the link. A player signs in, comes back to the set, and picks a turn from the list or goes through them in
     order. Each rating is saved as it's given. The same page shows admins each player's answers and a download of
     them all. Retire a turn there to take it out; players can't change their blind rating once given, and can't see
     each other's answers.

  **Backups:** save the players' data now and then:

  ```sh
  supabase db dump --data-only -f data.sql
  ```

  Plain `supabase db dump` saves only the table definitions, which the migrations already hold, not the rows. Keep
  the file somewhere private: it holds every player's games and labels.

## Page addresses

The site is one page that shows a different screen for each address: `/home`, `/battlelogs`, `/battlelogs/stats`,
`/reviewer`, `/reviewer/<game id>`, `/about`, `/signin`, `/calibrate`, `/handcheck`, `/admin` and `/admin/pool` (and the pages under the last four; see `PATHS` in `src/router.ts`). Amplify has to answer every one of them
with `index.html` and status 200. A `404-200` rule alone answers with status **404**, so browsers show the page while link
previews and search engines treat it as missing.

In the Amplify console, under **Hosting > Rewrites and redirects**, choose **Manage redirects** and paste these rules (Amplify
checks them top to bottom):

```json
[
  {
    "source": "https://www.rotomreview.app/<*>",
    "status": "302",
    "target": "https://rotomreview.app/<*>"
  },
  {
    "source": "</^[^.]+$|\\.(?!(css|js|map|json|txt|html|xml|webmanifest|png|jpg|gif|ico|svg|webp|woff|woff2|ttf|otf)$)([^.]+$)/>",
    "status": "200",
    "target": "/index.html"
  },
  {
    "source": "/<*>",
    "status": "404-200",
    "target": "/index.html"
  }
]
```

1. `www` goes to the bare domain, keeping the rest of the address (so `www.rotomreview.app/about` lands on `/about`, not the
   home page).
2. Any path without a file extension, or with an extension the site doesn't serve, gets `index.html` with status 200. Real
   files (scripts, styles, images, fonts, `privacy.html`) are served as themselves.
3. Anything left over, such as a missing image, still gets `index.html`, with status 404, so the app can say the page isn't
   there.

Amplify also adds a trailing slash to some paths (`/home` → `/home/`); the app accepts both and shows the address without it.
