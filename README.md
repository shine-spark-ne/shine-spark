# Spark by SHINE

A website where SHINE (Social Housing Innovation North East) members submit innovation ideas. Spark scores each idea against the frameworks your team sets, suggests a way of working and a starter plan, and connects members with partners who could help. It learns from the outcomes members record.

- **Live site:** https://shine-spark-ne.github.io/shine-spark/
- **Test site:** https://shine-spark-ne.github.io/shine-spark/staging/
- **Repository:** https://github.com/shine-spark-ne/shine-spark (moved from seanlawless1989/shine-spark on 3 Dec 2026)

- **Front end:** `index.html`, a static page served by GitHub Pages. Build it from `src/app.html` and `src/shim.js` with `python3 build.py <SUPABASE_URL> <PUBLISHABLE_KEY>`.
- **Data and AI:** the Supabase Edge Function `spark-api` (`supabase/functions/spark-api`). It is the only route to the `spark_docs` table, which has row-level security on and no policies, and to Claude.
- **Files:** shared files go to the public Supabase Storage bucket `spark-files` (25 MB, document and image types) through signed upload URLs from `spark-api`.
- **Access:** no logins or passcodes for members: anyone with the link can submit ideas, add partners and give feedback. Editors sign in from the footer with `SPARK_ADMIN_CODE` to change frameworks and settings and delete ideas.

## Secrets (Supabase → Edge Functions → Secrets)

| Name | What it is |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API key for scoring, plans and partner suggestions |
| `SPARK_PASSCODE` | Optional; no longer needed for members |
| `SPARK_ADMIN_CODE` | Editor passcode, kept to the core team |
| `SPARK_MODEL` | Optional. Claude model id; defaults to `claude-sonnet-5-5` |


## Test site

`staging/index.html` is a test copy of Spark at `/staging/` on the same Pages site. It sends `x-spark-env: test`, so it reads and writes a separate "test" data space in the same Supabase table (column `env`). Build both with:

    python3 build.py <SUPABASE_URL> <PUBLISHABLE_KEY>        # live: index.html
    python3 build.py <SUPABASE_URL> <PUBLISHABLE_KEY> test   # test: staging/index.html

## Feedback

The Feedback button (bottom right) saves to the `feedback` collection. Anyone can send; only editors can read it, at `#feedback`.
