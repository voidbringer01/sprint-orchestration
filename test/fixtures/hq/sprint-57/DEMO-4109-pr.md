# DEMO-4109: Handle a repeated payment callback

A second payment callback for the same order was treated as unknown and left the order in `PAYMENT_PENDING`.
It is now handled like the first one.

## Testing
- Unit test for the handler, integration test with two callbacks in a row.
