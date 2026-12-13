// Accessible, themeable single-select control with a portal-mounted menu.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search } from 'lucide-react'

const enabledIndex = (items, start, direction = 1) => {
  if (!items.length) return -1
  for (let step = 0; step < items.length; step += 1) {
    const index = (start + step * direction + items.length) % items.length
    if (!items[index].disabled) return index
  }
  return -1
}

export default function CustomSelect({
  id,
  value = '',
  onChange,
  options = [],
  placeholder = 'Choose an option',
  emptyLabel = 'No options available',
  className = '',
  style,
  disabled = false,
  searchable = false,
  ariaLabel,
  ariaLabelledBy,
  name,
}) {
  const generatedId = useId().replace(/:/g, '')
  const controlId = id || `select-${generatedId}`
  const listboxId = `${controlId}-listbox`
  const searchId = `${controlId}-search`
  const triggerRef = useRef(null)
  const popoverRef = useRef(null)
  const searchRef = useRef(null)
  const optionRefs = useRef([])
  const typeaheadRef = useRef({ text: '', timer: null })
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const [position, setPosition] = useState(null)

  const normalizedOptions = useMemo(() => options.map((option) => ({
    value: String(option.value ?? ''),
    label: String(option.label ?? option.value ?? ''),
    description: option.description ? String(option.description) : '',
    disabled: option.disabled === true,
  })), [options])
  const selected = normalizedOptions.find((option) => option.value === String(value))
  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return normalizedOptions
    return normalizedOptions.filter((option) => `${option.label} ${option.description}`.toLocaleLowerCase().includes(needle))
  }, [normalizedOptions, query])

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const desiredHeight = Math.min(360, 14 + filteredOptions.length * 44 + (searchable ? 54 : 0))
    const roomBelow = Math.max(0, viewportHeight - rect.bottom - 12)
    const roomAbove = Math.max(0, rect.top - 12)
    const openUp = roomBelow < Math.min(desiredHeight, 210) && roomAbove > roomBelow
    const room = openUp ? roomAbove : roomBelow
    const maxHeight = Math.max(120, Math.min(360, room || viewportHeight - 16, viewportHeight - 16))
    const width = Math.min(Math.max(rect.width, searchable ? 220 : 188), viewportWidth - 16)
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8))
    const menuHeight = Math.min(desiredHeight, maxHeight)
    const top = openUp
      ? Math.max(8, rect.top - menuHeight - 6)
      : Math.max(8, Math.min(rect.bottom + 6, viewportHeight - menuHeight - 8))
    setPosition({ left, top, width, maxHeight, openUp })
  }, [filteredOptions.length, searchable])

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false)
    setQuery('')
    setPosition(null)
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }, [])

  const openMenu = useCallback((startAtSelected = true) => {
    if (disabled) return
    const selectedIndex = normalizedOptions.findIndex((option) => option.value === String(value) && !option.disabled)
    const initialIndex = startAtSelected && selectedIndex >= 0
      ? selectedIndex
      : enabledIndex(normalizedOptions, 0, 1)
    setQuery('')
    setActiveIndex(initialIndex)
    setOpen(true)
  }, [disabled, normalizedOptions, value])

  const choose = useCallback((index) => {
    const option = filteredOptions[index]
    if (!option || option.disabled) return
    onChange?.(option.value)
    closeMenu(true)
  }, [closeMenu, filteredOptions, onChange])

  const moveActive = useCallback((direction) => {
    if (!filteredOptions.length) return
    const start = activeIndex < 0
      ? (direction > 0 ? 0 : filteredOptions.length - 1)
      : (activeIndex + direction + filteredOptions.length) % filteredOptions.length
    const next = enabledIndex(filteredOptions, start, direction)
    if (next >= 0) setActiveIndex(next)
  }, [activeIndex, filteredOptions])

  useEffect(() => {
    if (!open) return undefined
    updatePosition()
    const onOutsidePointer = (event) => {
      if (triggerRef.current?.contains(event.target) || popoverRef.current?.contains(event.target)) return
      closeMenu(false)
    }
    const onViewportChange = () => updatePosition()
    document.addEventListener('pointerdown', onOutsidePointer, true)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    const focusTimer = window.setTimeout(() => {
      if (searchable) searchRef.current?.focus()
    }, 0)
    return () => {
      document.removeEventListener('pointerdown', onOutsidePointer, true)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
      window.clearTimeout(focusTimer)
    }
  }, [open, searchable, updatePosition, closeMenu])

  useEffect(() => {
    if (!open || activeIndex < 0) return
    optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, activeIndex, filteredOptions.length])

  useEffect(() => () => {
    if (typeaheadRef.current.timer) window.clearTimeout(typeaheadRef.current.timer)
  }, [])

  const handleTypeahead = useCallback((key) => {
    const state = typeaheadRef.current
    state.text += key.toLocaleLowerCase()
    if (state.timer) window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => { state.text = ''; state.timer = null }, 650)
    const start = Math.max(0, activeIndex + 1)
    for (let step = 0; step < filteredOptions.length; step += 1) {
      const index = (start + step) % filteredOptions.length
      if (!filteredOptions[index].disabled && filteredOptions[index].label.toLocaleLowerCase().startsWith(state.text)) {
        setActiveIndex(index)
        if (!open) setOpen(true)
        return
      }
    }
  }, [activeIndex, filteredOptions, open])

  const handleTriggerKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) openMenu(true)
      else moveActive(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(activeIndex)
      else openMenu(true)
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      closeMenu(true)
    } else if (event.key === 'Tab' && open) {
      closeMenu(false)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setActiveIndex(enabledIndex(filteredOptions, 0, 1))
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setActiveIndex(enabledIndex(filteredOptions, filteredOptions.length - 1, -1))
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      handleTypeahead(event.key)
    }
  }

  const handleSearchKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (activeIndex < 0) setActiveIndex(enabledIndex(filteredOptions, 0, 1))
      else moveActive(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(activeIndex)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu(true)
    } else if (event.key === 'Tab') {
      closeMenu(false)
    }
  }

  const popover = open && position && typeof document !== 'undefined' ? createPortal(
    <div
      ref={popoverRef}
      className={`custom-select-popover${position.openUp ? ' opens-up' : ''}`}
      style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeMenu(true)
        }
      }}
    >
      {searchable && (
        <label className="custom-select-search" htmlFor={searchId}>
          <Search size={15} aria-hidden="true" />
          <input
            ref={searchRef}
            id={searchId}
            value={query}
            onChange={(event) => {
              const nextQuery = event.target.value
              const needle = nextQuery.trim().toLocaleLowerCase()
              const matches = normalizedOptions.filter((option) => !needle || `${option.label} ${option.description}`.toLocaleLowerCase().includes(needle))
              setQuery(nextQuery)
              setActiveIndex(matches.length ? enabledIndex(matches, 0, 1) : -1)
              requestAnimationFrame(updatePosition)
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search options…"
            autoComplete="off"
            aria-label="Search options"
            aria-controls={listboxId}
            aria-activedescendant={activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
          />
        </label>
      )}
      <div id={listboxId} className="custom-select-listbox" role="listbox" aria-labelledby={ariaLabelledBy} aria-label={ariaLabel || (ariaLabelledBy ? undefined : 'Options')}>
        {filteredOptions.length === 0 ? (
          <div className="custom-select-empty" role="status">{emptyLabel}</div>
        ) : filteredOptions.map((option, index) => {
          const isSelected = option.value === String(value)
          const isActive = index === activeIndex
          return (
            <div
              key={`${option.value}-${index}`}
              ref={(node) => { optionRefs.current[index] = node }}
              id={`${listboxId}-option-${index}`}
              role="option"
              aria-selected={isSelected}
              aria-disabled={option.disabled || undefined}
              className={`custom-select-option${isSelected ? ' selected' : ''}${isActive ? ' active' : ''}${option.disabled ? ' disabled' : ''}`}
              onMouseMove={() => { if (!option.disabled) setActiveIndex(index) }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              <span className="custom-select-option-copy">
                <span className="custom-select-option-label">{option.label}</span>
                {option.description && <small>{option.description}</small>}
              </span>
              {isSelected && <Check size={16} aria-hidden="true" />}
            </div>
          )
        })}
      </div>
    </div>,
    document.body,
  ) : null

  return (
    <div className="custom-select" style={style}>
      <button
        ref={triggerRef}
        id={controlId}
        name={name}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-disabled={disabled || undefined}
        disabled={disabled}
        className={`field-input custom-select-trigger ${className}`.trim()}
        onClick={() => open ? closeMenu(false) : openMenu(true)}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={`custom-select-value${!selected ? ' placeholder' : ''}`}>
          {selected?.label || placeholder}
        </span>
        <ChevronDown className={`custom-select-chevron${open ? ' open' : ''}`} size={17} aria-hidden="true" />
      </button>
      {popover}
    </div>
  )
}
