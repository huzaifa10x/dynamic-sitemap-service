// Keeps the package buildable without Next.js installed next to it.
declare module 'next/cache' {
  export function revalidatePath(path: string, type?: 'page' | 'layout'): void;
}
