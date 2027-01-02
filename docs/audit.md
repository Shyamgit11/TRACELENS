# Technical audit, January 2027

Written before the observatory redesign, by the same author as the code. It is not an independent review.

## Sound, and kept

- Layers: routes call services, services call repositories, and every query is limited to one project
- Batch IDs make a retried upload harmless
- Percentiles come from merged histograms, not from averaged percentiles
- Citations are checked by code, and an evidence report exists for when there is no AI answer
- Tests run on real PostgreSQL and Redis

## Found, and fixed

| Finding | Risk | Fix |
| --- | --- | --- |
| If Redis failed between saving an investigation and queueing it, the run stayed "queued" forever | An incident without evidence | A recovery job sends lost runs again, up to a limit |
| Detection and AI calls shared one worker | A slow AI provider could delay detection | Two queues with a worker each |
| Nobody could see whether the detector itself was running | A silent failure looks like good health | Job history, a pipeline page and Prometheus metrics |
| Sign-in attempts were limited per address only | Slow guessing from many addresses | The account locks for 15 minutes after 8 failures |
| No record of changes to members and keys | Misuse cannot be traced | Audit log |
| Replacing an API key broke the service that used it | Keys never get replaced | The old key works for 24 more hours |
| Any admin could remove the last admin | A project nobody can manage | Owner role |
| Sessions could not be seen or ended | A lost laptop stays signed in | Session list in Settings |
| No time limit on database statements | One heavy search could hold connections | 30 seconds |
| Large falls in traffic and mild combined changes were missed about half the time | Missed failures | A third detector, EWMA. See [results](architecture/ml-methodology.md). |
| Backups were described but never restored | An unusable backup | Scripts, and a tested restore |
| No browser test | Pages could break while all tests passed | One complete journey in a real browser. It found two bugs the first time it ran. |

## Found, and not fixed

| Gap | Why |
| --- | --- |
| Isolation depends on application code. There is no Row-Level Security in the database. | A second barrier needs a separate database role and changes every session. The isolation test calls every route as an outsider. |
| Projects are the top level, with no workspace above them | Nothing needs it yet |
| No multi-factor authentication, single sign-on, password reset or email verification | All but the first need an email or identity service |
| Trained models are not stored | They are fitted again in well under a second. The range and sample count are stored. |
| No telemetry queue in front of the database | A request is stored before it is acknowledged, so a queue would add a way to lose data. It would help with very high volume, which is out of scope. |
