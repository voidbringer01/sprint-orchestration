# Export filtered orders

{"date":"2026-12-01T09:00:00.000Z","source":"Support"}

## Problem
> Exports ignore filters.

## Who
> Store managers

## Evidence
> I need yesterday's shipments only.

## Success
> No manual cleanup.

## Out of scope
> PDF

## Code impact
> Reuse the existing query filters in orders-api.

## Risk
> Large exports can time out.

## Questions
~~~json
[{"question":"Include every matching page?","answer":""}]
~~~

## Tickets
~~~json
[{"type":"Story","title":"Export filtered orders","story":"As a manager I want to export orders faster.","criteria":"Given 86 matching orders, when I export, then the CSV has 86 rows.","size":"S","repos":["orders-api"],"labels":["export"]}]
~~~
