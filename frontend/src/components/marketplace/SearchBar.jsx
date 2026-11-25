import { useEffect, useRef } from 'react'
import SearchInput from '../ui/SearchInput'

export default function SearchBar({
  value,
  onChange,
  placeholder = 'Search tools by name or description…',
}) {
  const inputRef = useRef(null)

  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <SearchInput
      ref={inputRef}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      shortcut="⌘K"
    />
  )
}
