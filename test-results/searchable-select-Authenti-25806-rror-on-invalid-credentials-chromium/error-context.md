# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: searchable-select.spec.ts >> Authentication >> shows error on invalid credentials
- Location: tests/e2e/searchable-select.spec.ts:22:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: locator('[data-sonner-toaster]')
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" locator('[data-sonner-toaster]') with timeout 5000ms
  - waiting for locator('[data-sonner-toaster]')

```

```yaml
- link "Skip to main content":
  - /url: "#main-content"
- banner:
  - link "Bailsync home":
    - /url: /
    - text: Bailsync
  - navigation "Primary navigation":
    - link "Home":
      - /url: /
    - link "Matches":
      - /url: /matches
  - button "Switch to dark theme"
  - link "Sign in":
    - /url: /login
- main:
  - heading "Welcome back to the scorers’ room." [level=1]
  - paragraph: Run the match, manage your club, and keep every delivery accounted for.
  - paragraph: Built for match day
  - paragraph: Fast controls, resilient offline capture, and live updates for spectators.
  - text: Sign in to Bailsync Use your club account to manage teams and score matches. Email address
  - textbox "Email address":
    - /placeholder: you@club.com
    - text: wrong@test.com
  - text: Password Minimum 1 character
  - textbox "Password":
    - /placeholder: Enter your password
    - text: wrong
  - button "Sign in"
  - button "Use local demo account admin@bailsync.local · bailsync123"
  - paragraph:
    - text: New to Bailsync?
    - link "Create an account":
      - /url: /register
- alert
```

# Test source

```ts
  1   | import { test, expect, type Page } from "@playwright/test"
  2   | 
  3   | const ADMIN_EMAIL = "admin@gmail.com"      // SUPERADMIN - can create clubs/tournaments
  4   | const ADMIN_PASSWORD = "bailsync123"
  5   | const SCORER_EMAIL = "admin@bailsync.local" // ADMIN - can manage matches but not create clubs
  6   | const SCORER_PASSWORD = "bailsync123"
  7   | 
  8   | async function login(page: Page, email: string, password: string) {
  9   |   await page.goto("/login")
  10  |   await page.fill('input[type="email"]', email)
  11  |   await page.fill('input[type="password"]', password)
  12  |   await page.click('button:has-text("Sign in")')
  13  |   await expect(page).toHaveURL("/matches")
  14  | }
  15  | 
  16  | test.describe("Authentication", () => {
  17  |   test("signs in with demo credentials", async ({ page }) => {
  18  |     await login(page, SCORER_EMAIL, SCORER_PASSWORD)
  19  |     await expect(page.locator("h1")).toContainText("Matches")
  20  |   })
  21  | 
  22  |   test("shows error on invalid credentials", async ({ page }) => {
  23  |     await page.goto("/login")
  24  |     await page.fill('input[type="email"]', "wrong@test.com")
  25  |     await page.fill('input[type="password"]', "wrong")
  26  |     await page.click('button:has-text("Sign in")')
  27  |     // sonner toast renders as [data-sonner-toaster] with toast content
> 28  |     await expect(page.locator('[data-sonner-toaster]')).toBeVisible({ timeout: 5000 })
      |                                                         ^ Error: expect(locator).toBeVisible() failed
  29  |   })
  30  | })
  31  | 
  32  | test.describe("Match creation — SearchableSelect with create-new", () => {
  33  |   test.beforeEach(async ({ page }) => {
  34  |     await login(page, ADMIN_EMAIL, ADMIN_PASSWORD)
  35  |     await page.click('a:has-text("New match")')
  36  |     await expect(page).toHaveURL("/matches/new")
  37  |   })
  38  | 
  39  |   test("creates a new club via SearchableSelect and selects it", async ({ page }) => {
  40  |     const homeLabel = page.locator('label:has-text("Home club")')
  41  |     const homeContainer = homeLabel.locator("..")
  42  |     await homeContainer.locator('button, [role="combobox"]').first().click()
  43  | 
  44  |     const searchInput = page.locator('[data-testid="searchable-select-input"]')
  45  |     await searchInput.fill("Thunder CC")
  46  | 
  47  |     const createBtn = page.getByRole("button", { name: /Create new club/ })
  48  |     await expect(createBtn).toBeVisible()
  49  | 
  50  |     await createBtn.click()
  51  | 
  52  |     await expect(homeContainer).toContainText("Thunder CC")
  53  |   })
  54  | 
  55  |   test("creates a new tournament via SearchableSelect and selects it", async ({ page }) => {
  56  |     const tournamentLabel = page.locator('label:has-text("Tournament")')
  57  |     const tournamentContainer = tournamentLabel.locator("..")
  58  |     await tournamentContainer.locator('button, [role="combobox"]').first().click()
  59  | 
  60  |     const searchInput = page.locator('[data-testid="searchable-select-input"]')
  61  |     await searchInput.fill("Summer League")
  62  | 
  63  |     const createBtn = page.getByRole("button", { name: /Create new tournament/ })
  64  |     await expect(createBtn).toBeVisible()
  65  | 
  66  |     await createBtn.click()
  67  | 
  68  |     await expect(tournamentContainer).toContainText("Summer League")
  69  |   })
  70  | 
  71  |   test("submits match creation with existing clubs", async ({ page }) => {
  72  |     const homeLabel = page.locator('label:has-text("Home club")')
  73  |     const homeContainer = homeLabel.locator("..")
  74  |     await homeContainer.locator('button, [role="combobox"]').first().click()
  75  |     await page.getByRole("option", { name: /Eagles/ }).first().click()
  76  | 
  77  |     const awayLabel = page.locator('label:has-text("Away club")')
  78  |     const awayContainer = awayLabel.locator("..")
  79  |     await awayContainer.locator('button, [role="combobox"]').first().click()
  80  |     await page.getByRole("option", { name: /Hawks/ }).first().click()
  81  | 
  82  |     await page.fill('input[id="venue"]', "Test Ground")
  83  | 
  84  |     await page.click('button:has-text("Create and continue")')
  85  | 
  86  |     await expect(page).toHaveURL(/\/matches\/.*\/setup/)
  87  |   })
  88  | })
  89  | 
  90  | test.describe("Players page — SearchableSelect club with create-new", () => {
  91  |   test.beforeEach(async ({ page }) => {
  92  |     await login(page, ADMIN_EMAIL, ADMIN_PASSWORD)
  93  |     await page.click('a:has-text("Players")')
  94  |     await expect(page).toHaveURL("/players")
  95  |   })
  96  | 
  97  |   test("creates a new club via SearchableSelect when adding a player", async ({ page }) => {
  98  |     await page.click('button:has-text("Add player")')
  99  | 
  100 |     const clubLabel = page.locator('label:has-text("Club")')
  101 |     const clubContainer = clubLabel.locator("..")
  102 |     await clubContainer.locator('button, [role="combobox"]').first().click()
  103 | 
  104 |     const searchInput = page.locator('[data-testid="searchable-select-input"]')
  105 |     await searchInput.fill("Falcons CC")
  106 | 
  107 |     const createBtn = page.getByRole("button", { name: /Create new club/ })
  108 |     await expect(createBtn).toBeVisible()
  109 | 
  110 |     await createBtn.click()
  111 | 
  112 |     await expect(clubContainer).toContainText("Falcons CC")
  113 |   })
  114 | })
  115 | 
  116 | test.describe("Scoring console — SearchableSelect player with create-new", () => {
  117 |   test("creates a new player via SearchableSelect in scoring console", async ({ page }) => {
  118 |     await login(page, SCORER_EMAIL, SCORER_PASSWORD)
  119 | 
  120 |     await page.click('a:has-text("View match centre")')
  121 |     await expect(page).toHaveURL("/matches")
  122 | 
  123 |     const liveLoc = page.locator('text=LIVE')
  124 |     if ((await liveLoc.count()) > 0) {
  125 |       await liveLoc.first().click()
  126 |       await page.click('a:has-text("View")')
  127 |     }
  128 | 
```