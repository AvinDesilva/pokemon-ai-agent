# Hosting Battle Review on AWS

This guide puts the site on AWS Amplify Hosting at a subdomain of your IONOS domain, for example `review.example.com`.
Replace `example.com` and `review` with your own names throughout.

When you're done:

- Every push to `main` builds, tests and deploys the site on its own.
- The site has HTTPS on your domain. AWS issues and renews the certificate.
- Sign-in works for anyone: Google, plus email links sent from your own domain.

## Why Amplify, and why a subdomain

**Amplify Hosting** connects to the GitHub repo, runs `amplify.yml` (already in the repo), and serves `dist/` through
CloudFront. The other way, an S3 bucket plus CloudFront plus an ACM certificate plus a GitHub Actions deploy job, gives
the same result with four things to wire up instead of one. You can move to it later if you need its extra control.

**A subdomain** (`review.example.com`) works with IONOS DNS as it is: it only takes a CNAME record. The bare domain
(`example.com`) can't use a CNAME. Amplify then needs an ALIAS or ANAME record, which IONOS doesn't appear to offer. If
you want the bare domain later, see [Using the bare domain](#using-the-bare-domain).

**Cost.** Amplify charges about $0.01 per build minute, $0.023 per GB-month stored and $0.15 per GB served. A build
takes about two minutes and the site is under 2 MB, so expect pennies a month at this traffic. Check the
[pricing page](https://aws.amazon.com/amplify/pricing/) for your region. SES email costs about $0.10 per 1,000 emails.
To be safe, set an AWS Budget alert at about $5 a month (Billing → Budgets).

## Decide first

1. **Subdomain name.** For example `review`, `battles` or `app`.
2. **Public or invite-only.** Engine ratings aren't validated yet; the pages already say so.
   - Invite-only: leave the Google consent screen in **Testing** and add each tester's Google address as a test
     user (step 6). Also turn off email sign-ups (step 7), since anyone can request an email link.
   - Public: publish the consent screen (step 6) and set up email (step 7).
3. **Contact address for the privacy page.** Use one you actually read. IONOS domains usually include email
   forwarding, so an address like `privacy@example.com` that forwards to your inbox works well.

---

## 1. Get the repo ready

1. In [public/privacy.html](../public/privacy.html), replace both `REPLACE-WITH-CONTACT-EMAIL` with your contact
   address, and read the page through. The build refuses to deploy while the placeholder is there.
2. Merge this branch to `main`. Amplify will deploy whatever is on `main`.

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

`customHttp.yml` in the repo adds security headers: HTTPS only, no framing by other sites, no MIME sniffing. Amplify
reads it on each deploy.

## 3. Connect your IONOS domain

### In Amplify

1. In the app, open **Hosting → Custom domains → Add domain**.
2. Enter the bare domain (`example.com`) → **Configure domain**. Amplify doesn't manage the DNS here, so it will say
   so. That's expected.
3. In the subdomain list, remove the bare-domain entry and the `www` entry. Add one subdomain, `review`, pointing to
   the `main` branch.
4. Leave the certificate as the **Amplify managed certificate** → **Add domain**.
5. Amplify now shows two records to add at IONOS. Keep the page open:
   - **SSL verification CNAME:** a name like `_c3e2d7eaf1e656b73f46cd6980fdc0e.example.com` and a value like
     `_xxxx.acm-validations.aws.`
   - **Subdomain CNAME:** name `review`, value like `d1abcdefghij.cloudfront.net`.

### In IONOS

1. Log in → **Menu → Domains & SSL** → click the domain → **DNS**.
2. **Add record → CNAME**, once for each record above:
   - **Host name:** only the part before your domain. IONOS adds `.example.com` itself, so enter
     `_c3e2d7eaf1e656b73f46cd6980fdc0e`, not the full name. If you paste the full name you get
     `_c3e...example.com.example.com`, and verification never finishes.
   - **Points to:** the value Amplify gave. Drop a trailing dot if IONOS rejects it.
   - **TTL:** 1 hour is fine.
3. If IONOS says a record already exists for that host name, delete the old one first. This mostly happens with
   `www`, which IONOS fills with parking records.
4. Save. Leave these records in place for good: AWS uses the verification CNAME to renew the certificate every year.

### Wait for it

Back in Amplify, the domain moves through *SSL creation → SSL configuration → Domain activation → Available*. It's
usually done within an hour, but third-party DNS can take up to 48. Add the records promptly: a domain left waiting
too long can stick in *Pending verification* (if it does, remove the domain in Amplify and add it again). To check
from your Mac:

```sh
dig +short review.example.com CNAME        # should print the cloudfront.net name
dig +short _c3e2d7eaf1e656b73f46cd6980fdc0e.example.com CNAME
```

When it says **Available**, open `https://review.example.com`.

## 4. Tell Supabase about the new address

Sign-in sends people back to `site_url` or to an address in `additional_redirect_urls`. Anything else is refused.

1. In [supabase/config.toml](../supabase/config.toml):

   ```toml
   site_url = "https://review.example.com"
   additional_redirect_urls = ["https://review.example.com/**", "http://localhost:5173/**", "http://127.0.0.1:5173/**"]
   ```

   Keep the localhost entries so `npm run dev` can still sign in.
2. The push also sends the Google provider settings, and `secret = "env(SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET)"` reads
   the secret from your shell. Set it first, or the push could blank the live secret. The secret is on the OAuth
   client's page in Google Cloud.

   ```sh
   export SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET='GOCSPX-...'
   supabase config push
   ```

3. **Read the diff before you confirm.** It should change only `site_url` and `additional_redirect_urls`. If it shows
   anything else (the Google secret, MFA, email settings), answer no and find out why first.
4. Commit the `config.toml` change.

## 5. Tell Google about the new address

In [Google Cloud console](https://console.cloud.google.com/), pick the project that holds the OAuth client:

1. **APIs & Services → Credentials** → your OAuth 2.0 client:
   - **Authorized JavaScript origins:** add `https://review.example.com`.
   - **Authorized redirect URIs:** leave it as `https://crgeynzoenkysmssaavl.supabase.co/auth/v1/callback`. Google
     sends people to Supabase, not to your site.
   - Save. Changes can take a few minutes to apply.
2. **Google Auth Platform → Branding:**
   - App name: `Battle Review`; user support email: your address.
   - App home page: `https://review.example.com`.
   - Privacy policy: `https://review.example.com/privacy.html`.
   - **Authorized domains:** add `example.com`. Google may ask you to prove you own it in Google Search Console. That
     takes one TXT record at IONOS (DNS → Add record → TXT, host name `@`, the value Search Console gives).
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

1. Open **Amazon SES**. Pick a region (for example `us-east-1`). The SMTP address below depends on it.
2. **Configuration → Identities → Create identity → Domain** → `example.com`.
3. Leave **Easy DKIM** on, with RSA 2048. Create it. SES lists **three CNAME records**.
4. Add all three at IONOS the same way as in step 3, with only the host name part (e.g. `abc123._domainkey`).
5. Add a DMARC record at IONOS as well, so mail from the domain is less likely to land in spam:
   TXT, host name `_dmarc`, value `v=DMARC1; p=none;`.
6. Wait until the identity shows **Verified** (usually under an hour).

### 7b. Leave the SES sandbox

A new SES account can only send to addresses you've verified yourself. That's fine for a test with your own
address, but not for other players.

1. In SES, open **Account dashboard → Request production access**.
2. Mail type: **Transactional**. Website: `https://review.example.com`. Describe the use plainly: "One-time sign-in
   links that users request themselves on the site. Low volume, no marketing, no lists. Bounces and complaints are
   handled by SES's default suppression list."
3. AWS usually answers within a day. If it asks questions, answer them; a vague request is the usual reason for a
   refusal.

### 7c. Create SMTP credentials

1. In SES, open **SMTP settings → Create SMTP credentials**. This creates an IAM user that can only send email.
2. Download the username and password; the password is shown only once. These are not your normal AWS access keys.
3. Note the **SMTP endpoint**: `email-smtp.<region>.amazonaws.com`.

### 7d. Point Supabase at SES

1. In the Supabase dashboard, open **Authentication → Emails → SMTP Settings** → turn on **Enable Custom SMTP**:

   | Field | Value |
   | --- | --- |
   | Sender email | `noreply@example.com` (any address at the verified domain) |
   | Sender name | `Battle Review` |
   | Host | `email-smtp.<region>.amazonaws.com` |
   | Port | `587` |
   | Username / Password | the SES SMTP credentials |

2. Save. Then open **Authentication → Rate Limits** and set the email limit. Custom SMTP lifts the cap of 2 per hour;
   about 30 per hour is plenty to start.
3. Mirror it in `supabase/config.toml`, or a later `supabase config push` may turn SMTP off again:

   ```toml
   [auth.email.smtp]
   enabled = true
   host = "email-smtp.us-east-1.amazonaws.com"
   port = 587
   user = "env(SUPABASE_AUTH_EMAIL_SMTP_USER)"
   pass = "env(SUPABASE_AUTH_EMAIL_SMTP_PASS)"
   admin_email = "noreply@example.com"
   sender_name = "Battle Review"
   ```

   Then set the two variables in your shell before any future `supabase config push`, along with the Google secret.
   Check the diff each time.

### Or: no email sign-in

For an invite-only site with Google only, turn off **Authentication → Sign In / Providers → Email** in Supabase, and
mirror that in `config.toml` (`[auth.email] enable_signup = false`). The sign-in page will still show the email form
until the app is changed to hide it, so ask for that change if you take this route.

## 8. Check it works

Use a private browser window, so you start with no saved sign-in:

- [ ] `https://review.example.com` loads, with a padlock (valid certificate).
- [ ] **Continue with Google** signs you in and returns you to the site, not to localhost.
- [ ] An email sign-in link arrives (check spam the first time) and signs you in.
- [ ] Paste a log, save it, then reload on your phone after signing in there: the game is in your library.
- [ ] The **Privacy policy** link on the sign-in page opens and shows your contact address.
- [ ] `curl -sI https://review.example.com | grep -i -E 'strict-transport|x-frame'` shows both headers.
- [ ] A friend's Google account (if public), or a listed tester (if invite-only), can sign in. Someone not listed
      sees Google's "access blocked" page.

## Day to day

- **Deploys:** push to `main`. The build runs the tests, and a failing test stops the deploy.
- **Rollback:** Amplify → the branch → pick an earlier deployment → **Redeploy this version**.
- **Branch previews:** Amplify can give every branch its own URL, but sign-in won't work on those until each URL is
  added to Supabase's redirect list. Leave previews off for now.
- **Supabase free plan:** free projects have been paused after about a week with no activity. Check the plan rules in
  the Supabase dashboard, and upgrade before players rely on the site.

## Using the bare domain

If you later want `example.com` itself rather than a subdomain, you have two options:

- **Redirect it.** Use IONOS's domain forwarding (Domains & SSL → the domain → **Redirect**) to send `example.com`
  to `https://review.example.com`. Nothing changes at AWS.
- **Move the DNS to Route 53.** Create a hosted zone for `example.com` in Route 53 (about $0.50 a month). Copy over
  every existing record you rely on first, especially MX and TXT if the domain has email at IONOS. Then, at IONOS,
  switch the domain to custom name servers and enter Route 53's four. The domain stays registered at IONOS. Amplify
  can then set up the bare domain and `www` itself.
