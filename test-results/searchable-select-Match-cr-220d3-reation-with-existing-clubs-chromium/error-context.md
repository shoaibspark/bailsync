# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: searchable-select.spec.ts >> Match creation — SearchableSelect with create-new >> submits match creation with existing clubs
- Location: tests/e2e/searchable-select.spec.ts:71:3

# Error details

```
Error: locator.click: Target page, context or browser has been closed
Call log:
  - waiting for getByRole('option', { name: /Eagles/ }).first()

```

```
Error: write EPIPE
```