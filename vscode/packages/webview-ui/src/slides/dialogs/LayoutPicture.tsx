/** A small drawing of a layout, by the name the engine gives it. */
export function LayoutPicture(props: { id: string }) {
  const lines = (x: number, y: number, width: number, count: number) =>
    Array.from({ length: count }, (_, i) => (
      <rect
        key={`${x}-${i}`}
        x={x}
        y={y + i * 9}
        width={i % 3 === 2 ? width * 0.7 : width}
        height="3"
        rx="1.5"
        fill="#a9b2bf"
      />
    ));
  const title = <rect x="10" y="10" width="68" height="6" rx="2" fill="#4a5568" />;
  const picture = (x: number, y: number, width: number, height: number) => (
    <g>
      <rect x={x} y={y} width={width} height={height} rx="2" fill="#e3e8ef" />
      <path
        d={`M${x + 6} ${y + height - 6}l${width * 0.25} ${-height * 0.4} ${width * 0.2} ${height * 0.25} ${width * 0.15} ${-height * 0.18} ${width * 0.2} ${height * 0.33}z`}
        fill="#b5c0ce"
      />
    </g>
  );
  const drawn = () => {
    switch (props.id) {
      case 'title':
        return (
          <>
            <rect x="30" y="32" width="100" height="9" rx="2" fill="#4a5568" />
            <rect x="48" y="50" width="64" height="4" rx="2" fill="#a9b2bf" />
          </>
        );
      case 'section':
        return <rect x="38" y="40" width="84" height="9" rx="2" fill="#4a5568" />;
      case 'blank':
        return null;
      case 'two-columns':
        return (
          <>
            {title}
            {lines(10, 30, 62, 5)}
            {lines(88, 30, 62, 5)}
          </>
        );
      case 'comparison':
        return (
          <>
            {title}
            {[10, 86].map((x) => (
              <g key={x}>
                <rect x={x} y="28" width="64" height="44" rx="2" fill="#e3e8ef" />
                <rect x={x} y="28" width="64" height="10" rx="2" fill="#8794a8" />
                {lines(x + 6, 46, 50, 2)}
              </g>
            ))}
          </>
        );
      case 'picture-text':
        return (
          <>
            {title}
            {picture(10, 28, 64, 46)}
            {lines(88, 30, 62, 5)}
          </>
        );
      case 'quote':
        return (
          <>
            {lines(30, 32, 100, 3)}
            <rect x="60" y="64" width="40" height="3" rx="1.5" fill="#4a5568" />
          </>
        );
      case 'table':
        return (
          <>
            {title}
            <path d="M24 28h112M24 40h112M24 76h112" stroke="#4a5568" stroke-width="1.5" />
            {[24, 66, 108].map((x) => (
              <g key={x}>
                <rect x={x} y="32.5" width="22" height="3" rx="1.5" fill="#4a5568" />
                {lines(x, 47, 18, 3)}
              </g>
            ))}
          </>
        );
      case 'diagram':
        return (
          <>
            {title}
            <g fill="#e3e8ef" stroke="#8794a8" stroke-width="1.5">
              <rect x="24" y="40" width="40" height="20" rx="3" />
              <rect x="96" y="40" width="40" height="20" rx="3" />
              <path d="M64 50h30m-5-4l5 4-5 4" fill="none" />
            </g>
          </>
        );
      default:
        return (
          <>
            {title}
            {lines(10, 30, 136, 5)}
          </>
        );
    }
  };
  return (
    <svg class="sl-layout" viewBox="0 0 160 90" aria-hidden="true">
      {drawn()}
    </svg>
  );
}
