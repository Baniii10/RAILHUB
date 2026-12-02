'use client'

import React, { useEffect, useRef, useState } from 'react'
import { NightTrainBumper } from '@/remotion/NightTrainBumper'

const FPS = 30
const TOTAL_FRAMES = 360

export default function NightTrainBumperPlayer() {
  const containerRef = useRef(null)
  const frameRef = useRef(0)
  const rafRef = useRef(null)
  const lastTimeRef = useRef(null)
  const [frame, setFrame] = useState(0)
  const [compHeight, setCompHeight] = useState(450)

  // Resize observer to match container dimensions
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const updateDims = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        const nextH = Math.max(420, Math.min(1200, Math.round(800 * (rect.height / rect.width))))
        setCompHeight(prev => (Math.abs(prev - nextH) > 8 ? nextH : prev))
      }
    }

    updateDims()
    const ro = new ResizeObserver(updateDims)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // rAF-based frame ticker at ~30fps
  useEffect(() => {
    const interval = 1000 / FPS

    const tick = (timestamp) => {
      if (lastTimeRef.current === null) lastTimeRef.current = timestamp
      const elapsed = timestamp - lastTimeRef.current

      if (elapsed >= interval) {
        lastTimeRef.current = timestamp - (elapsed % interval)
        frameRef.current = (frameRef.current + 1) % TOTAL_FRAMES
        setFrame(frameRef.current)
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="rh-login-remotion-stage"
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 270,
        overflow: 'hidden',
        backgroundColor: '#050813',
        userSelect: 'none',
      }}
      aria-label="Animasi Kereta Malam RAILHUB"
    >
      <NightTrainBumper frame={frame} width={800} height={compHeight} />
    </div>
  )
}
