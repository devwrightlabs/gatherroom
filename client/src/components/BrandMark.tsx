export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="64" height="64" rx="16" fill="#14162B" />
      <rect x="11" y="13" width="32" height="32" rx="9" stroke="#F05A3B" strokeWidth="4.5" />
      <rect x="21" y="19" width="32" height="32" rx="9" stroke="#EAB308" strokeWidth="4" fill="#14162B" fillOpacity="0.72" />
      <path d="M37 26.5L39.2 32.8L45.5 35L39.2 37.2L37 43.5L34.8 37.2L28.5 35L34.8 32.8L37 26.5Z" fill="#10B981" />
    </svg>
  );
}
