"use client"

import * as React from "react"
import { format } from "date-fns"
import { CalendarIcon } from "lucide-react"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

function mergeDateAndTime(date: Date, time: string): Date {
  const [hours, minutes] = time.split(":").map((part) => Number(part))
  const next = new Date(date)
  next.setHours(
    Number.isFinite(hours) ? hours : 0,
    Number.isFinite(minutes) ? minutes : 0,
    0,
    0,
  )
  return next
}

type DateTimePickerProps = {
  id?: string
  value: Date | null
  onChange: (value: Date | null) => void
  placeholder?: string
  disabled?: boolean
  clearable?: boolean
  className?: string
}

/**
 * Shadcn Calendar inside a popover, paired with a time field — the replacement
 * for `<input type="datetime-local">`.
 */
export function DateTimePicker({
  id,
  value,
  onChange,
  placeholder = "Pick a date and time",
  disabled = false,
  clearable = true,
  className,
}: DateTimePickerProps) {
  const [open, setOpen] = React.useState(false)
  const [time, setTime] = React.useState(value ? format(value, "HH:mm") : "12:00")

  // Keep the time field in step when the value is set from outside.
  React.useEffect(() => {
    if (value) setTime(format(value, "HH:mm"))
  }, [value])

  const selectDay = (day: Date | undefined) => {
    if (!day) return
    onChange(mergeDateAndTime(day, time))
  }

  const changeTime = (next: string) => {
    setTime(next)
    if (value) onChange(mergeDateAndTime(value, next))
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn(
            "h-10 w-full justify-start gap-2 px-3 font-normal",
            !value && "text-muted-foreground",
            className,
          )}
        >
          <CalendarIcon data-icon="inline-start" />
          <span className="truncate">
            {value ? format(value, "dd MMM yyyy, HH:mm") : placeholder}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-auto p-0">
        <div className="p-3">
          <Calendar
            mode="single"
            selected={value ?? undefined}
            defaultMonth={value ?? undefined}
            onSelect={selectDay}
            className="w-full p-0"
          />
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <div className="flex items-center gap-2">
            <Label htmlFor={id ? `${id}-time` : undefined} className="text-xs text-muted-foreground">
              Time
            </Label>
            <Input
              id={id ? `${id}-time` : undefined}
              type="time"
              step={60}
              value={time}
              onChange={(event) => changeTime(event.target.value)}
              className="h-8 w-28"
            />
          </div>
          <div className="flex items-center gap-1">
            {clearable && value ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChange(null)
                  setOpen(false)
                }}
              >
                Clear
              </Button>
            ) : null}
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
