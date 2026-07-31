'use client'

import * as React from 'react'
import {
  motion,
  useMotionValue,
  useSpring,
  type SpringOptions,
} from 'motion/react'

import { cn } from '../../../../lib/utils'

type BubbleColors = {
  first: string
  second: string
  third: string
  fourth: string
  fifth: string
  sixth: string
}

export type BubbleBackgroundProps = React.ComponentProps<'div'> & {
  interactive?: boolean
  transition?: SpringOptions
  colors?: BubbleColors
}

const NOISE_SVG_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='.45'/%3E%3C/svg%3E"

export const BubbleBackground = React.forwardRef<
  HTMLDivElement,
  BubbleBackgroundProps
>(function BubbleBackground(
  {
    className,
    children,
    interactive = false,
    transition = { stiffness: 100, damping: 20 },
    colors = {
      first: '18,113,255',
      second: '221,74,255',
      third: '0,220,255',
      fourth: '200,50,50',
      fifth: '180,180,50',
      sixth: '140,100,255',
    },
    ...props
  },
  ref,
) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  React.useImperativeHandle(ref, () => containerRef.current as HTMLDivElement)

  const mouseX = useMotionValue(0)
  const mouseY = useMotionValue(0)
  const springX = useSpring(mouseX, transition)
  const springY = useSpring(mouseY, transition)

  const rectRef = React.useRef<DOMRect | null>(null)
  const rafIdRef = React.useRef<number | null>(null)

  React.useLayoutEffect(() => {
    const updateRect = () => {
      if (containerRef.current) {
        rectRef.current = containerRef.current.getBoundingClientRect()
      }
    }

    updateRect()

    const el = containerRef.current
    const ro = new ResizeObserver(updateRect)
    if (el) ro.observe(el)

    window.addEventListener('resize', updateRect)
    window.addEventListener('scroll', updateRect, { passive: true })

    return () => {
      ro.disconnect()
      window.removeEventListener('resize', updateRect)
      window.removeEventListener('scroll', updateRect)
    }
  }, [])

  React.useEffect(() => {
    if (!interactive) return
    const el = containerRef.current
    if (!el) return

    const handleMouseMove = (e: MouseEvent) => {
      const rect = rectRef.current
      if (!rect) return

      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2

      if (rafIdRef.current != null) cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = requestAnimationFrame(() => {
        mouseX.set(e.clientX - centerX)
        mouseY.set(e.clientY - centerY)
      })
    }

    el.addEventListener('mousemove', handleMouseMove as EventListener, {
      passive: true,
    })

    return () => {
      el.removeEventListener('mousemove', handleMouseMove as EventListener)
      if (rafIdRef.current != null) cancelAnimationFrame(rafIdRef.current)
    }
  }, [interactive, mouseX, mouseY])

  return (
    <div
      ref={containerRef}
      data-slot="bubble-background"
      className={cn(
        'relative size-full overflow-hidden bg-gradient-to-br from-[#E7ECF4] to-[#F2F4F7]',
        className,
      )}
      {...props}
    >
      {/* iOS Safari fixes */}
      <style>{`
        @supports (-webkit-touch-callout: none) {
          .ios-no-goo {
            filter: blur(26px) !important;
          }

          .ios-no-blend {
            mix-blend-mode: normal !important;
            opacity: 0.55 !important;
          }

          .ios-noise {
            mix-blend-mode: normal !important;
            opacity: 0.12 !important;
          }
        }
      `}</style>

      <style>
        {`
          :root {
            --first-color: ${colors.first};
            --second-color: ${colors.second};
            --third-color: ${colors.third};
            --fourth-color: ${colors.fourth};
            --fifth-color: ${colors.fifth};
            --sixth-color: ${colors.sixth};
          }
        `}
      </style>

      {/* SVG filter */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        className="absolute left-0 top-0 h-0 w-0"
      >
        <defs>
          {/* ✅ Safari/WebKit: expand filter region to prevent clipping */}
          <filter
            id="goo"
            x="-50%"
            y="-50%"
            width="200%"
            height="200%"
            filterUnits="objectBoundingBox"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="16" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8"
              result="goo"
            />
            <feBlend in="SourceGraphic" in2="goo" />
          </filter>
        </defs>
      </svg>

      {/* Bubble layers */}
      <div
        className="absolute inset-0 ios-no-goo"
        style={{
          filter: 'url(#goo) blur(40px)',
          willChange: 'filter, transform',
        }}
      >
        <motion.div
          className="absolute left-[10%] top-[10%] size-[80%] rounded-full mix-blend-hard-light ios-no-blend bg-[radial-gradient(circle_at_center,rgba(var(--first-color),0.8)_0%,rgba(var(--first-color),0)_50%)]"
          animate={{ y: [-50, 50, -50] }}
          transition={{ duration: 30, ease: 'easeInOut', repeat: Infinity }}
        />

        <motion.div
          className="absolute inset-0 flex items-center justify-center origin-[calc(50%-400px)]"
          animate={{ rotate: 360 }}
          transition={{
            duration: 20,
            ease: 'linear',
            repeat: Infinity,
            repeatType: 'loop',
          }}
        >
          <div className="size-[80%] rounded-full mix-blend-hard-light ios-no-blend bg-[radial-gradient(circle_at_center,rgba(var(--second-color),0.8)_0%,rgba(var(--second-color),0)_50%)]" />
        </motion.div>

        <motion.div
          className="absolute inset-0 flex items-center justify-center origin-[calc(50%+400px)]"
          animate={{ rotate: 360 }}
          transition={{ duration: 40, ease: 'linear', repeat: Infinity }}
        >
          <div className="absolute left-[calc(50%-500px)] top-[calc(50%+200px)] size-[80%] rounded-full mix-blend-hard-light ios-no-blend bg-[radial-gradient(circle_at_center,rgba(var(--third-color),0.8)_0%,rgba(var(--third-color),0)_50%)]" />
        </motion.div>

        <motion.div
          className="absolute left-[10%] top-[10%] size-[80%] rounded-full mix-blend-hard-light ios-no-blend bg-[radial-gradient(circle_at_center,rgba(var(--fourth-color),0.8)_0%,rgba(var(--fourth-color),0)_50%)] opacity-70"
          animate={{ x: [-50, 50, -50] }}
          transition={{ duration: 40, ease: 'easeInOut', repeat: Infinity }}
        />

        <motion.div
          className="absolute inset-0 flex items-center justify-center origin-[calc(50%_-_800px)_calc(50%_+_200px)]"
          animate={{ rotate: 360 }}
          transition={{ duration: 20, ease: 'linear', repeat: Infinity }}
        >
          <div className="absolute left-[calc(50%-80%)] top-[calc(50%-80%)] size-[160%] rounded-full mix-blend-hard-light ios-no-blend bg-[radial-gradient(circle_at_center,rgba(var(--fifth-color),0.8)_0%,rgba(var(--fifth-color),0)_50%)]" />
        </motion.div>

        {interactive && (
          <motion.div
            className="absolute size-full rounded-full mix-blend-hard-light ios-no-blend bg-[radial-gradient(circle_at_center,rgba(var(--sixth-color),0.8)_0%,rgba(var(--sixth-color),0)_50%)] opacity-70"
            style={{
              x: springX,
              y: springY,
            }}
          />
        )}
      </div>

      {/* Noise overlay */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 ios-noise"
        style={{
          backgroundImage: `url("${NOISE_SVG_DATA_URI}")`,
          backgroundRepeat: 'repeat',
          backgroundSize: '160px 160px',
          opacity: 0.08,
          mixBlendMode: 'overlay',
        }}
      />

      {children}
    </div>
  )
})

BubbleBackground.displayName = 'BubbleBackground'
