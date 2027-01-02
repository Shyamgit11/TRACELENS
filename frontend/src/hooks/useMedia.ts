import { type RefObject, useEffect, useState, useSyncExternalStore } from 'react'

export const useMedia = (query: string) =>
  useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia?.(query)
      list?.addEventListener('change', changed)
      return () => list?.removeEventListener('change', changed)
    },
    () => window.matchMedia?.(query).matches ?? false,
  )

/** True while the element is on screen and the tab is in front. */
export function useOnScreen(ref: RefObject<Element | null>) {
  const [inside, setInside] = useState(true)
  const [front, setFront] = useState(!document.hidden)
  useEffect(() => {
    const changed = () => setFront(!document.hidden)
    document.addEventListener('visibilitychange', changed)
    let observer: IntersectionObserver | undefined
    if (ref.current && 'IntersectionObserver' in window) {
      observer = new IntersectionObserver(([entry]) => setInside(entry.isIntersecting))
      observer.observe(ref.current)
    }
    return () => {
      document.removeEventListener('visibilitychange', changed)
      observer?.disconnect()
    }
  }, [ref])
  return inside && front
}

export function useWidth(ref: RefObject<Element | null>) {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    setWidth(ref.current.clientWidth)
    if (!('ResizeObserver' in window)) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return width
}
