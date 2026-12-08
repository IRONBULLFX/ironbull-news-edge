# Ironbull News Edge

Predicts beat/miss vs consensus for USD high-impact releases, logs every call before the
release, and scores it against the first official print.

## Netlify environment variables
- `FRED_KEY` (required): FRED API key
- `TWELVE_DATA_KEY` (optional): records gold's reaction after each release
- `FIRECRAWL_API_KEY` (optional): fast scoring from ForexFactory actuals, and the 12-month backtest
- `ACCESS_CODE` (optional): makes the dashboard private

## How it runs
- `tick` runs hourly at :25 and starts `engine-background`
- `engine-background` pulls the calendar + FRED, fits models, logs and scores calls
- `/api/state` serves the latest snapshot to the page
- Test offline: `npm test`
