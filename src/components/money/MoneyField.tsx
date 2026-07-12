'use client'

import type { NumberFieldClientComponent } from 'payload'

import { FieldDescription, FieldError, FieldLabel, useField } from '@payloadcms/ui'
import React, { useEffect, useState } from 'react'

import { CURRENCY_SYMBOL, majorToMinor, minorToMajor } from '@/lib/money'

/**
 * Renders a paisa-valued number field as major-unit BDT.
 *
 * The `draft` string is deliberately kept separate from the stored `value`. If the
 * input were driven straight off `minorToMajor(value)`, typing "12." would normalise
 * to "12.00" mid-keystroke and jump the caret to the end. So we let the user type
 * freely, and only push a parsed value up when the draft is a valid amount.
 */
export const MoneyField: NumberFieldClientComponent = (props) => {
  const { field, path, readOnly } = props
  const { value, setValue, showError, errorMessage } = useField<number>({ path })

  const [draft, setDraft] = useState('')
  const [focused, setFocused] = useState(false)

  // Reflect external changes (form reset, another hook writing the field) — but never
  // while the user is mid-keystroke, or we'd fight them for the caret.
  useEffect(() => {
    if (!focused) {
      setDraft(typeof value === 'number' ? minorToMajor(value) : '')
    }
  }, [value, focused])

  /**
   * Amounts mid-typing. Permits the incomplete states a user passes through ("", "-",
   * "12", "12.") but NOT a third decimal place, letters, or a second dot.
   *
   * The keystroke is *rejected* rather than accepted-and-discarded. If we let "10.005"
   * into the draft, the box would read 10.005 while the stored value silently stayed
   * behind — you'd save and get a different number than the one on screen. In an
   * accounting system that is the worst possible failure: quiet and plausible.
   */
  const PARTIAL_AMOUNT = /^-?\d{0,12}(\.\d{0,2})?$/

  const handleChange = (raw: string) => {
    const next = raw.replace(/,/g, '') // tolerate pasted "1,250.50"
    if (next !== '' && !PARTIAL_AMOUNT.test(next)) return // refuse the keystroke

    setDraft(next)

    if (next === '' || next === '-') {
      setValue(null)
      return
    }
    const paisa = majorToMinor(next)
    if (paisa !== null) setValue(paisa)
    // "12." parses to null but is a legitimate waypoint — keep the last good value.
  }

  return (
    <div className={['field-type', 'number', showError && 'error'].filter(Boolean).join(' ')}>
      <FieldLabel label={field?.label} path={path} required={field?.required} />
      <div className="field-type__wrap">
        <div style={{ alignItems: 'center', display: 'flex', gap: '0.4rem' }}>
          <span aria-hidden style={{ color: 'var(--theme-elevation-500)' }}>
            {CURRENCY_SYMBOL}
          </span>
          <input
            className="field-input"
            disabled={readOnly}
            id={`field-${path.replace(/\./g, '__')}`}
            inputMode="decimal"
            name={path}
            onBlur={() => {
              setFocused(false)
              // Normalise on the way out: "12" -> "12.00"
              setDraft(typeof value === 'number' ? minorToMajor(value) : '')
            }}
            onChange={(e) => handleChange(e.target.value)}
            onFocus={(e) => {
              setFocused(true)
              // Select the existing amount so typing replaces it. Without this, clicking
              // into a field showing "0.00" and typing "1250" would build "0.001250" —
              // which has three decimals, so every keystroke gets refused above and the
              // field appears frozen. Standard behaviour for amount inputs.
              e.target.select()
            }}
            placeholder="0.00"
            style={{ fontVariantNumeric: 'tabular-nums' }}
            value={draft}
          />
        </div>
        {showError && <FieldError message={errorMessage} path={path} showError />}
        {field?.admin?.description && (
          <FieldDescription description={field.admin.description} path={path} />
        )}
      </div>
    </div>
  )
}
