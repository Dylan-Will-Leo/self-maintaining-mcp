# Orders API changelog

## 2.0.0

- `GET /orders` (`listOrders`) is now limited to 10 requests per minute per API key, down from 100. Requests over the limit get `429 Too Many Requests` with a `Retry-After` header.
- Fixed a typo in the `getOrder` description.
