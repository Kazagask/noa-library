import {clsx} from 'clsx';
import {twMerge} from 'tailwind-merge';

/** Merge conditional class names and de-duplicate conflicting Tailwind utilities. */
export function cn(...inputs){return twMerge(clsx(inputs));}

/** Touch-friendly minimum target (44x44 px) as a single class name. */
export const TAP_TARGET='min-h-11 min-w-11';
