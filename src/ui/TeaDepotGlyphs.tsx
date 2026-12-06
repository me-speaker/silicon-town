import type { InventoryItemView, WorldFeedbackToast } from './contracts'

export type PatternKind = 'WATER' | 'CLOUD' | 'GENERIC'

export function detectPatternKind(text: string): PatternKind {
  if (/水纹|≋/.test(text)) return 'WATER'
  if (/云纹|◇/.test(text)) return 'CLOUD'
  return 'GENERIC'
}

export function cleanPatternLabel(patternMark: string): string {
  return patternMark.replace(/^[≋◇]\s*/, '').trim() || patternMark
}

export function extractObjectiveHighlight(objectiveText: string): {
  kind: PatternKind | null
  patternLabel: string | null
  serialCode: string | null
} {
  const kind = /水纹|≋/.test(objectiveText)
    ? 'WATER'
    : /云纹|◇/.test(objectiveText)
      ? 'CLOUD'
      : null
  const patternMatch = objectiveText.match(/(水纹签|云纹签)/)
  const serialMatch = objectiveText.match(/[甲乙丙丁戊己庚辛]-\d{2}/)
  return {
    kind,
    patternLabel:
      patternMatch?.[1] ??
      (kind === 'WATER' ? '水纹签' : kind === 'CLOUD' ? '云纹签' : null),
    serialCode: serialMatch?.[0] ?? null,
  }
}

export function PatternEmblem({
  patternMark,
  size = 28,
  className = '',
}: {
  patternMark: string
  size?: number
  className?: string
}) {
  const kind = detectPatternKind(patternMark)

  if (kind === 'WATER') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="3"
          fill="#EBF2F0"
          stroke="#265B60"
          strokeWidth="1.2"
        />
        <rect
          x="4.5"
          y="4.5"
          width="23"
          height="23"
          rx="1.5"
          stroke="#265B60"
          strokeOpacity="0.28"
          strokeWidth="0.8"
        />
        <path
          d="M6.5 12.2C8.7 9.6 11.1 9.6 13.3 12.2C15.5 14.8 17.9 14.8 20.1 12.2C22.1 9.9 23.8 9.9 25.5 12.2"
          stroke="#1E5258"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M6.5 17.4C8.7 14.8 11.1 14.8 13.3 17.4C15.5 20 17.9 20 20.1 17.4C22.1 15.1 23.8 15.1 25.5 17.4"
          stroke="#1E5258"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M8.5 22.3C10.4 20.5 12.4 20.5 14.3 22.3C16.2 24.1 18.2 24.1 20.1 22.3C21.6 20.9 22.8 20.9 23.8 22.1"
          stroke="#265B60"
          strokeOpacity="0.72"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  if (kind === 'CLOUD') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="3"
          fill="#F5EFE2"
          stroke="#8A5E2B"
          strokeWidth="1.2"
        />
        <rect
          x="4.5"
          y="4.5"
          width="23"
          height="23"
          rx="1.5"
          stroke="#8A5E2B"
          strokeOpacity="0.28"
          strokeWidth="0.8"
        />
        <path
          d="M8.2 19.6C6.7 19.6 5.8 18.4 6.2 17C6.6 15.5 8 14.9 9.4 15.2C9.8 12.4 12.4 10.6 15.2 11.1C16.9 9.4 20 9.6 21.4 11.8C22.4 13.3 22.1 15.2 20.8 16.3C22.8 16.2 24.6 17.1 25 18.7C25.4 20.1 24.4 21.4 22.7 21.4H10.3"
          stroke="#7C4E1E"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M11.6 18.4C12.7 17.3 14.5 17.4 15.4 18.6C16.3 19.7 17.9 19.7 19 18.6"
          stroke="#8A5E2B"
          strokeOpacity="0.75"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="3"
        fill="#F2ECE0"
        stroke="#7A6750"
        strokeWidth="1.2"
      />
      <path
        d="M16 7.5L23.5 16L16 24.5L8.5 16L16 7.5Z"
        stroke="#5C4A38"
        strokeWidth="1.5"
      />
      <circle cx="16" cy="16" r="2.2" fill="#5C4A38" />
    </svg>
  )
}

export function CinnabarSealStamp({
  active,
  size = 24,
  label = '印',
}: {
  active: boolean
  size?: number
  label?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0 transition-transform duration-150"
    >
      {active ? (
        <>
          <rect x="2" y="2" width="24" height="24" rx="2.5" fill="#B33A2B" />
          <rect
            x="4.2"
            y="4.2"
            width="19.6"
            height="19.6"
            rx="1.2"
            stroke="#FAF5EB"
            strokeOpacity="0.82"
            strokeWidth="1.15"
          />
          <text
            x="14"
            y="18.6"
            textAnchor="middle"
            fill="#FAF5EB"
            fontSize="12.5"
            fontWeight="700"
            fontFamily="Noto Serif SC, Songti SC, SimSun, serif"
          >
            {label}
          </text>
        </>
      ) : (
        <>
          <rect
            x="2.5"
            y="2.5"
            width="23"
            height="23"
            rx="2.5"
            fill="#EDE6D6"
            fillOpacity="0.65"
            stroke="#8C765A"
            strokeOpacity="0.45"
            strokeWidth="1.1"
            strokeDasharray="2.4 2"
          />
          <text
            x="14"
            y="18.6"
            textAnchor="middle"
            fill="#8C765A"
            fillOpacity="0.42"
            fontSize="12"
            fontWeight="600"
            fontFamily="Noto Serif SC, Songti SC, SimSun, serif"
          >
            {label}
          </text>
        </>
      )}
    </svg>
  )
}

export function ItemKindGlyph({
  kind,
  className = 'w-3.5 h-3.5',
}: {
  kind: InventoryItemView['kind']
  className?: string
}) {
  if (kind === 'RECEIPT') {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
        <path
          d="M3.5 2.5H12.5V13.5L10.5 12.2L8 13.5L5.5 12.2L3.5 13.5V2.5Z"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M5.5 5.8H10.5M5.5 8.5H9.2"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (kind === 'TEA_PACK') {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
        <rect
          x="3"
          y="4.2"
          width="10"
          height="9"
          rx="1.4"
          stroke="currentColor"
          strokeWidth="1.25"
        />
        <path
          d="M3 7.8H13M8 4.2V13.2M6 2.6L8 4.2L10 2.6"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M3 6.5H13L11.8 13H4.2L3 6.5Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 6.5C5.5 4.4 6.6 3 8 3C9.4 3 10.5 4.4 10.5 6.5"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  )
}

export function ToneGlyph({
  tone,
  className = 'w-4 h-4 shrink-0',
}: {
  tone: WorldFeedbackToast['tone']
  className?: string
}) {
  if (tone === 'SUCCESS') {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.35" />
        <path
          d="M5.3 8.2L7.2 10L10.8 6.2"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  if (tone === 'REJECT') {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.35" />
        <path
          d="M5.7 5.7L10.3 10.3M10.3 5.7L5.7 10.3"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (tone === 'WARNING') {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
        <path
          d="M8 2.6L14 13H2L8 2.6Z"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M8 6.4V9.4"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <circle cx="8" cy="11.3" r="0.8" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 7.2V11.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="8" cy="5" r="0.85" fill="currentColor" />
    </svg>
  )
}

export function CloseGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4.2 4.2L11.8 11.8M11.8 4.2L4.2 11.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function ClockGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.25" />
      <path
        d="M8 4.8V8.2L10.4 9.6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
