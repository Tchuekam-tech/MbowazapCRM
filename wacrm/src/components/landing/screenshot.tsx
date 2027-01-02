import { getImageProps, type StaticImageData } from 'next/image';

import { cn } from '@/lib/utils';

/**
 * A product screen in a window frame on wide viewports and in a phone frame on
 * narrow ones. Each viewport downloads only its own capture.
 */
export function Screenshot({
  desktop,
  phone,
  alt,
  eager = false,
  className,
}: {
  desktop: StaticImageData;
  phone: StaticImageData;
  alt: string;
  /** Set for the image above the fold. */
  eager?: boolean;
  className?: string;
}) {
  const wide = getImageProps({
    alt,
    src: desktop,
    sizes: '(min-width: 1200px) 1072px, 90vw',
  }).props;
  const narrow = getImageProps({
    alt,
    src: phone,
    sizes: '18rem',
    loading: eager ? 'eager' : 'lazy',
    fetchPriority: eager ? 'high' : 'auto',
  }).props;

  return (
    <div
      className={cn(
        'mx-auto w-full max-w-[18rem] overflow-hidden rounded-[2.25rem] border-[6px] border-[#15171c] bg-white shadow-[0_30px_60px_-30px_rgba(0,0,0,0.55)]',
        'md:max-w-none md:rounded-2xl md:border md:border-black/10',
        className
      )}
    >
      <div
        aria-hidden="true"
        className="hidden h-8 items-center gap-1.5 border-b border-black/[0.07] bg-[#f6f7f9] px-4 md:flex"
      >
        <span className="size-2.5 rounded-full bg-[#d5d8de]" />
        <span className="size-2.5 rounded-full bg-[#d5d8de]" />
        <span className="size-2.5 rounded-full bg-[#d5d8de]" />
      </div>
      <picture>
        <source
          media="(min-width: 768px)"
          srcSet={wide.srcSet}
          sizes={wide.sizes}
          width={wide.width}
          height={wide.height}
        />
        <img {...narrow} alt={alt} className="block h-auto w-full" />
      </picture>
    </div>
  );
}
