import { useEffect, useState } from 'react';

const DEFAULT_LOGO = '/brand/e-madaaris-logo.jpeg';

/**
 * The E-MADAARIS default mark when no school logo exists, or the active school's uploaded logo.
 * Automatically falls back to DEFAULT_LOGO if an external image fails to load.
 */
export default function BrandLogo({ school, logoUrl: explicitUrl, className = '', imgClassName = '', tile = false, style, alt }) {
  const name = school?.school_name || 'E-MADAARIS';
  const candidate = explicitUrl ?? school?.logo_url ?? DEFAULT_LOGO;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [candidate]);

  const src = !failed && candidate ? candidate : DEFAULT_LOGO;

  return (
    <span className={`brand-logo${tile ? ' brand-logo-tile' : ''} ${className}`.trim()} style={style}>
      <img
        src={src}
        alt={alt || `${name} logo`}
        className={imgClassName}
        loading="eager"
        onError={() => {
          if (src !== DEFAULT_LOGO) setFailed(true);
        }}
      />
    </span>
  );
}

export { DEFAULT_LOGO };
