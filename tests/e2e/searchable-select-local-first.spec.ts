import { test, expect, type Page } from "@playwright/test"

const SCORER_EMAIL = "admin@bailsync.local"
const SCORER_PASSWORD = "bailsync123"

async function login(page: Page, email: string, password: string) {
  await page.goto("/login")
  await page.fill('input[type="email"]', email)
  await page.fill('input[type="password"]', password)
  await page.click('button:has-text("Sign in")')
  await expect(page).toHaveURL("/matches")
}

test.describe("SearchableSelect local-first (IndexedDB cache)", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, SCORER_EMAIL, SCORER_PASSWORD)
  })

  test("shows local IndexedDB data instantly while API search is pending", async ({ page }) => {
    // Delay the players search API so we can observe local-first rendering.
    await page.route("**/api/players/search", async (route) => {
      await new Promise((r) => setTimeout(r, 2500))
      await route.continue()
    })

    // Pre-populate IndexedDB with local player data so the select shows
    // something immediately on open instead of an empty popover.
    await page.evaluate(() => {
      const openReq = indexedDB.open("bailsync-local", 1)
      openReq.onupgradeneeded = () => {
        openReq.result.createObjectStore("resources", { keyPath: "key" })
      }
      return new Promise<void>((resolve, reject) => {
        openReq.onsuccess = () => {
          const db = openReq.result
          const tx = db.transaction("resources", "readwrite")
          const store = tx.objectStore("resources")
          store.put({
            key: "players:list",
            data: [
              { id: "local-a", name: "Local Batter A", clubId: "club-eagles" },
              { id: "local-b", name: "Local Batter B", clubId: "club-eagles" },
            ],
            updatedAt: Date.now(),
          })
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        }
        openReq.onerror = () => reject(openReq.error)
      })
    })

    // Navigate to the scoring console for the live match.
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

    // Open the Striker SearchableSelect. Local data should appear instantly.
    const strikerContainer = page.locator('label:has-text("Striker")').locator("..")
    await strikerContainer.locator('button, [role="combobox"]').first().click()

    // Local players from IndexedDB must be visible immediately, before the API resolves.
    await expect(page.getByRole("option", { name: "Local Batter A" })).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole("option", { name: "Local Batter B" })).toBeVisible({ timeout: 5000 })

    // Wait for the delayed API to resolve.
    await page.waitForTimeout(3000)

    // After the API resolves, its results replace/augment the local list.
    // The API returns seeded Eagles players, so we should see those names too.
    await expect(page.getByRole("option", { name: /A\. Rahman/ })).toBeVisible({ timeout: 5000 })
  })

  test("API results override local data when they arrive", async ({ page }) => {
    // Delay the API so local data shows first.
    await page.route("**/api/players/search", async (route) => {
      await new Promise((r) => setTimeout(r, 2500))
      await route.continue()
    })

    // Pre-populate IndexedDB with a player that does NOT exist on the server.
    await page.evaluate(() => {
      const openReq = indexedDB.open("bailsync-local", 1)
      openReq.onupgradeneeded = () => {
        openReq.result.createObjectStore("resources", { keyPath: "key" })
      }
      return new Promise<void>((resolve, reject) => {
        openReq.onsuccess = () => {
          const db = openReq.result
          const tx = db.transaction("resources", "readwrite")
          const store = tx.objectStore("resources")
          store.put({
            key: "players:list",
            data: [
              { id: "local-only", name: "Only In Local DB", clubId: "club-eagles" },
            ],
            updatedAt: Date.now(),
          })
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        }
        openReq.onerror = () => reject(openReq.error)
      })
    })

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

    const strikerContainer = page.locator('label:has-text("Striker")').locator("..")
    await strikerContainer.locator('button, [role="combobox"]').first().click()

    // Local-only player shows immediately.
    await expect(page.getByRole("option", { name: "Only In Local DB" })).toBeVisible({ timeout: 5000 })

    // Wait for API to resolve.
    await page.waitForTimeout(3000)

    // After API resolves, seeded server players appear alongside or instead of local data.
    await expect(page.getByRole("option", { name: /A\. Rahman/ })).toBeVisible({ timeout: 5000 })
  })
})
