// @vitest-environment jsdom

import * as React from "react"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"

import { MultiSelectCombobox } from "@/components/multi-select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"

const options = [
  { value: "option-1", label: "Pak Warrior CC" },
  { value: "option-2", label: "Shaheen CC" },
]

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: ResizeObserverMock,
  })

  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = () => {}
  }
})

afterEach(() => {
  cleanup()
})

describe("MultiSelectCombobox", () => {
  it("filters by club name and reports the selected club ID", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <>
        <label htmlFor="clubs">Club access</label>
        <MultiSelectCombobox
          id="clubs"
          options={options}
          value={[]}
          onChange={onChange}
        />
      </>,
    )

    const input = screen.getByLabelText("Club access")
    await user.click(input)
    await user.type(input, "shaheen")

    const option = await screen.findByRole("option", { name: "Shaheen CC" })
    expect(screen.queryByRole("option", { name: "Pak Warrior CC" })).not.toBeInTheDocument()
    await user.click(option)

    expect(onChange).toHaveBeenCalledWith(["option-2"])
  })

  it("renders the selected club names as removable chips", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <MultiSelectCombobox
        options={options}
        value={["option-1"]}
        onChange={onChange}
      />,
    )

    expect(screen.getByText("Pak Warrior CC")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /remove/i }))

    expect(onChange).toHaveBeenCalledWith([])
  })

  it("selects an option from inside the modal editor dialog", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const dialogContentRef = React.createRef<HTMLDivElement>()

    render(
      <Dialog open modal={true}>
        <DialogContent ref={dialogContentRef}>
          <DialogTitle>Edit user</DialogTitle>
          <DialogDescription>Edit user access.</DialogDescription>
          <label htmlFor="dialog-clubs">Club access</label>
          <MultiSelectCombobox
            id="dialog-clubs"
            options={options}
            value={[]}
            onChange={onChange}
            portalContainer={dialogContentRef}
          />
        </DialogContent>
      </Dialog>,
    )

    const input = screen.getByLabelText("Club access")
    await user.click(input)
    const option = await screen.findByRole("option", { name: "Pak Warrior CC" })
    await user.click(option)

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(["option-1"])
    })
  })

  it("portals the popup into the dialog content so the modal cannot block it", async () => {
    const user = userEvent.setup()
    const dialogContentRef = React.createRef<HTMLDivElement>()

    render(
      <Dialog open modal={true}>
        <DialogContent ref={dialogContentRef}>
          <DialogTitle>Edit user</DialogTitle>
          <DialogDescription>Edit user access.</DialogDescription>
          <MultiSelectCombobox
            options={options}
            value={[]}
            onChange={vi.fn()}
            portalContainer={dialogContentRef}
          />
        </DialogContent>
      </Dialog>,
    )

    await user.click(screen.getByRole("combobox"))

    const option = await screen.findByRole("option", { name: "Pak Warrior CC" })
    const dialogContent = document.querySelector('[data-slot="dialog-content"]')

    expect(dialogContent).not.toBeNull()
    expect(dialogContent?.contains(option)).toBe(true)
  })
})
