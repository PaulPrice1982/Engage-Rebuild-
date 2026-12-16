# Build seven, Phase 0: summary for Paul

16/12/2026. Analysis only. No product code, database or test was changed, and nothing touches build 6.1 or TDR Bridal's start on 17/12/2026.

## Where we are

Every metric in the spec (RPT-001 to RPT-027) has been checked against the code. Of 487 metrics:

| Status | Count | Meaning |
|---|---|---|
| Met | 53 | Shown to customers today, with the spec's meaning |
| Partial | 252 | The data is there, but it is not calculated, uses a different meaning, or is staff-only |
| Missing | 182 | The data is not captured at all |

Subscription and consumption (RPT-024) is largely done. Handover, bookings, leads and conversation reports have the data but no report over it. Website visitors, campaigns, follow-up, customer feedback, cross-sell and multi-website reporting are mostly missing.

Details: `EXISTING-AUDIT.md`, `TRACEABILITY.csv`, `COMPETITOR-EVIDENCE.md`, `GAP-AND-ARCHITECTURE.md`.

## Top risks

1. **History is short.** Messages are deleted at 30 days and conversation records at 90 days. Today's 90-day dashboard compares against a previous period that has partly been deleted, so its % change is too high. No report can show a year or a previous-year comparison until we keep daily figures, and those figures only start from the day we switch them on.
2. **Three released figures mean something different from the spec.** "Engagement rate", pipeline "Qualified" and the dashboard conversation count (which includes test conversations). Correcting them changes numbers TDR will see from 17/12/2026.
3. **No website tracking.** Engage only knows about visitors who open the assistant. Website visitor and campaign reports need new counting on customers' websites, which needs a consent check.
4. **No CRM connection yet.** Funnel, revenue and return-on-investment reports depend on HubSpot, Salesforce and BridalLive outcomes. BridalLive access takes 3 to 5 business days and its API limits are not confirmed.
5. **Equal reporting.** Some reporting sits behind features we switch on per customer. The spec says every customer gets the same reporting.
6. **Live performance.** The extra load of the new background jobs on the production database has not been measured.
7. **Competitor evidence is thin.** Only LiveChat, Tidio and Qualified could be checked; the other 17 were blocked by the network.
8. **Pace.** Six reports a day from 04/01/2027 only works if the decisions below are made before then.

## Decisions needed

Recommended option first.

**Q1. Shall we keep durable daily figures so reports can show more than 90 days?**
1. Yes, build them first on 04/01/2027 (recommended, £0 new infrastructure; some extra database storage)
2. Yes, and also keep conversation records for 13 months instead of 90 days
3. No, keep reports to 90 days

**Q2. How should we correct the three figures that mean something different from the spec?**
1. Correct them on Dev now, and release to Live after TDR's first days, with a dated note on the dashboard (recommended)
2. Show the old and new figures side by side for one month, then switch
3. Keep the current figures and give the spec measures new names

**Q3. How should we count website visitors who do not open the assistant?**
1. Anonymous daily counts of page views and launcher views, with nothing stored on the visitor's device, and the consent position checked before Live (recommended, £0 new infrastructure; database load to be measured)
2. Full visit and session tracking, only for visitors who accept the website's cookie banner
3. No website counting; visitor reports cover assistant visitors only

**Q4. Shall we ask visitors to rate their conversation?**
1. Optional thumbs up or down when the conversation ends (recommended, £0)
2. Optional 1 to 5 rating with a comment box
3. No prompt; customer experience is judged from outcomes only

**Q5. How do we choose the follow-up email supplier?**
1. I prepare a shortlist of three dedicated email services with UK or EU hosting and verified monthly prices before 04/01/2027, and you choose (recommended)
2. Use our existing email sender for follow-up until volumes justify a dedicated service (no new supplier cost)
3. You name the supplier

**Q6. Should every customer see every report, even for features they do not use?**
1. Yes. Every customer sees every report; sections for features they do not use say "not in use" with no figures (recommended)
2. No. Keep hiding those sections, as today

**Q7. How should we report on customers with several websites?**
1. Group workspaces under one account for reporting only, with no change to sign-in or billing (recommended, £0 new infrastructure)
2. Leave multi-website reporting until a customer with several websites signs
3. A full account level with shared users and billing

**Q8. Should AI write sentiment and summaries in reports?**
1. No. Use rule-based flags and template wording (recommended, £0)
2. Yes, after measuring the model cost on Dev and bringing it back to you

**Q9. How should we show where visitors are?**
1. From the browser's time zone and language (recommended, £0)
2. From IP address, using a location supplier, with its cost brought back to you first

**Q10. Can scheduled reports and alerts go through our existing email sender?**
1. Yes, with a monthly cap per customer (recommended; cost depends on our current email plan, which I cannot see)
2. Wait and send them through the follow-up supplier from Q5

**Q11. May we add an open-source spreadsheet library for Excel exports?**
1. Yes (recommended, £0 licence)
2. No. CSV and PDF only

HubSpot, Salesforce and BridalLive are already decided. The Salesforce token design is decided on 04/01/2027, as agreed.

## What I could not check

- 17 of the 20 competitors (network blocked), and the Tidio and Qualified help centres.
- HubSpot and Salesforce field lists. No calls were made; they are not needed until build starts.
- BridalLive's API (host not on the allowed list).
- Prices for an email supplier, an IP location supplier, and our current email and database hosting plans.
- Database load on production.

## Paul's answers (16/12/2026)

All eleven questions are answered; the full wording is in docs/REPORTING-SPEC.md under "PHASE 0 DECISIONS". Two answers differ from the recommendation and add work before Live: Q1 keeps conversation records for 13 months (retention policy and privacy wording needed), and Q3 tracks full sessions only with cookie consent (a consent check on each customer site). Q5 uses the existing email sender, so no new supplier is needed before 04/01.
