"use client"

import * as React from "react"
import { ChevronsUpDownIcon } from "lucide-react"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  createComboboxItems,
  useComboboxAnchor,
} from "@/components/ui/combobox"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type ComboboxOption = {
  value: string
  label: string
}

/**
 * Projects the options into a Base UI items collection so the option ID is the
 * selection value while the option name is the label used for filtering and
 * rendering. Filtering therefore matches what the user sees ("Shaheen CC"),
 * not the opaque ID.
 */
function useComboboxItems(options: ComboboxOption[]) {
  return React.useMemo(
    () =>
      createComboboxItems(options, {
        getValue: (option: ComboboxOption) => option.value,
        getLabel: (option: ComboboxOption) => option.label,
      }),
    [options],
  )
}

/**
 * A modal Radix dialog disables pointer events on `<body>`, which blocks a popup
 * that Base UI portaled to `<body>`. When the combobox lives inside a dialog,
 * pass that dialog's content element as `portalContainer` so the popup is
 * rendered inside it and stays clickable.
 *
 * The container must be `undefined` (not `null`) when there is no dialog: Base UI
 * treats an explicit `null` container as "not resolved yet" and renders no popup.
 */
export function MultiSelectCombobox({
  options,
  value,
  onChange,
  placeholder = "Select options",
  emptyLabel = "No options found.",
  disabled,
  className,
  id,
  portalContainer,
}: {
  options: ComboboxOption[]
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  emptyLabel?: string
  disabled?: boolean
  className?: string
  id?: string
  /**
   * Element (or ref to it) the popup is portaled into. Pass the surrounding
   * dialog's content element when the combobox is rendered inside a modal.
   */
  portalContainer?: HTMLElement | React.RefObject<HTMLElement | null>
}) {
  const anchor = useComboboxAnchor()
  const items = useComboboxItems(options)
  const labelFor = React.useCallback(
    (item: string) => options.find((option) => option.value === item)?.label ?? item,
    [options],
  )

  return (
    <Combobox
      multiple
      autoHighlight
      items={items}
      value={value}
      onValueChange={(next) => onChange(next as string[])}
      disabled={disabled}
    >
      <ComboboxChips ref={anchor} className={className}>
        <ComboboxValue>
          {(selected: string[]) => (
            <React.Fragment>
              {selected.map((item) => (
                <ComboboxChip key={item}>{labelFor(item)}</ComboboxChip>
              ))}
              <ComboboxChipsInput
                id={id}
                placeholder={selected.length ? "" : placeholder}
                disabled={disabled}
              />
            </React.Fragment>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor} container={portalContainer}>
        <ComboboxEmpty>{emptyLabel}</ComboboxEmpty>
        <ComboboxList>
          {(option: ComboboxOption) => (
            <ComboboxItem key={option.value} value={option.value}>
              <span className="flex-1 truncate">{option.label}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

export function MultiSelectTrigger({
  options,
  value,
  onChange,
  placeholder = "Select options",
  disabled,
  className,
}: {
  options: ComboboxOption[]
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const items = useComboboxItems(options)
  const labels = value
    .map((item) => options.find((option) => option.value === item)?.label ?? item)
    .filter(Boolean)

  return (
    <Combobox
      multiple
      autoHighlight
      open={open}
      onOpenChange={setOpen}
      items={items}
      value={value}
      onValueChange={(next) => onChange(next as string[])}
      disabled={disabled}
    >
      <ComboboxTrigger
        render={<Button variant="outline" role="combobox" aria-expanded={open} className={cn("w-full justify-between font-normal", className)} />}
      >
        <span className={cn("truncate", !labels.length && "text-muted-foreground")}>
          {labels.length ? labels.join(", ") : placeholder}
        </span>
        <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />
      </ComboboxTrigger>
      <ComboboxContent>
        <ComboboxEmpty>No options found.</ComboboxEmpty>
        <ComboboxList>
          {(option: ComboboxOption) => (
            <ComboboxItem key={option.value} value={option.value}>
              <span className="flex-1 truncate">{option.label}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
