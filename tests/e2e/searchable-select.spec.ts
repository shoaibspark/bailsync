import { test, expect, type Page } from "@playwright/test"

const ADMIN_EMAIL = "admin@gmail.com"      // SUPERADMIN - can create clubs/tournaments
const ADMIN_PASSWORD = "bailsync123"
const SCORER_EMAIL = "admin@bailsync.local" // ADMIN - can manage matches but not create clubs
const SCORER_PASSWORD = "bailsync123"

async function login(page: Page, email: string, password: string) {
  await page.goto("/login")
  await page.fill('input[type="email"]', email)
  await page.fill('input[type="password"]', password)
  await page.click('button:has-text("Sign in")')
  await expect(page).toHaveURL("/matches")
}

test.describe("Authentication", () => {
  test("signs in with demo credentials", async ({ page }) => {
    await login(page, SCORER_EMAIL, SCORER_PASSWORD)
    await expect(page.locator("h1")).toContainText("Matches")
  })

  test("shows error on invalid credentials", async ({ page }) => {
    await page.goto("/login")
    await page.fill('input[type="email"]', "wrong@test.com")
    await page.fill('input[type="password"]', "wrong")
    await page.click('button:has-text("Sign in")')
    // sonner toast renders as [data-sonner-toaster] with toast content
    await expect(page.locator('[data-sonner-toaster]')).toBeVisible({ timeout: 5000 })
  })
})

test.describe("Match creation — SearchableSelect with create-new", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASSWORD)
    await page.click('a:has-text("New match")')
    await expect(page).toHaveURL("/matches/new")
  })

  test("creates a new club via SearchableSelect and selects it", async ({ page }) => {
    const homeLabel = page.locator('label:has-text("Home club")')
    const homeContainer = homeLabel.locator("..")
    await homeContainer.locator('button, [role="combobox"]').first().click()

    const searchInput = page.locator('[data-testid="searchable-select-input"]')
    await searchInput.fill("Thunder CC")

    const createBtn = page.getByRole("button", { name: /Create new club/ })
    await expect(createBtn).toBeVisible()

    await createBtn.click()

    await expect(homeContainer).toContainText("Thunder CC")
  })

  test("creates a new tournament via SearchableSelect and selects it", async ({ page }) => {
    const tournamentLabel = page.locator('label:has-text("Tournament")')
    const tournamentContainer = tournamentLabel.locator("..")
    await tournamentContainer.locator('button, [role="combobox"]').first().click()

    const searchInput = page.locator('[data-testid="searchable-select-input"]')
    await searchInput.fill("Summer League")

    const createBtn = page.getByRole("button", { name: /Create new tournament/ })
    await expect(createBtn).toBeVisible()

    await createBtn.click()

    await expect(tournamentContainer).toContainText("Summer League")
  })

  test("submits match creation with existing clubs", async ({ page }) => {
    const homeLabel = page.locator('label:has-text("Home club")')
    const homeContainer = homeLabel.locator("..")
    await homeContainer.locator('button, [role="combobox"]').first().click()
    await page.getByRole("option", { name: /Eagles/ }).first().click()

    const awayLabel = page.locator('label:has-text("Away club")')
    const awayContainer = awayLabel.locator("..")
    await awayContainer.locator('button, [role="combobox"]').first().click()
    await page.getByRole("option", { name: /Hawks/ }).first().click()

    await page.fill('input[id="venue"]', "Test Ground")

    await page.click('button:has-text("Create and continue")')

    await expect(page).toHaveURL(/\/matches\/.*\/setup/)
  })
})

test.describe("Players page — SearchableSelect club with create-new", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASSWORD)
    await page.click('a:has-text("Players")')
    await expect(page).toHaveURL("/players")
  })

  test("creates a new club via SearchableSelect when adding a player", async ({ page }) => {
    await page.click('button:has-text("Add player")')

    const clubLabel = page.locator('label:has-text("Club")')
    const clubContainer = clubLabel.locator("..")
    await clubContainer.locator('button, [role="combobox"]').first().click()

    const searchInput = page.locator('[data-testid="searchable-select-input"]')
    await searchInput.fill("Falcons CC")

    const createBtn = page.getByRole("button", { name: /Create new club/ })
    await expect(createBtn).toBeVisible()

    await createBtn.click()

    await expect(clubContainer).toContainText("Falcons CC")
  })
})

test.describe("Scoring console — SearchableSelect player with create-new", () => {
  test("creates a new player via SearchableSelect in scoring console", async ({ page }) => {
    await login(page, SCORER_EMAIL, SCORER_PASSWORD)

    await page.click('a:has-text("View match centre")')
    await expect(page).toHaveURL("/matches")

    const liveLoc = page.locator('text=LIVE')
    if ((await liveLoc.count()) > 0) {
      await liveLoc.first().click()
      await page.click('a:has-text("View")')
    }

    const url = page.url()
    if (url.includes("/setup")) {
      await page.click('button:has-text("Start scoring")')
      await expect(page).toHaveURL(/\/matches\/.*\/score/)
    }

    await expect(page.locator('text=Open the innings')).toBeVisible({ timeout: 10000 })

    const strikerLabel = page.locator('label:has-text("Striker")')
    const strikerContainer = strikerLabel.locator("..")
    await strikerContainer.locator('button, [role="combobox"]').first().click()

    const searchInput = page.locator('[data-testid="searchable-select-input"]')
    await searchInput.fill("New Player")

    const createBtn = page.getByRole("button", { name: /Create new player/ })
    await expect(createBtn).toBeVisible()

    await createBtn.click()

    await expect(strikerContainer).toContainText("New Player")
  })
})
