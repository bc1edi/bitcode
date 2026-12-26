import { Image, type ImageProps } from 'expo-image';

/**
 * An image shipped with the app. The disk cache of expo-image names it by resource number and version code,
 * and a build with the same version code can give that number to another image: only the memory cache is safe.
 */
export function BundledImage(props: Omit<ImageProps, 'cachePolicy'>) {
  return <Image {...props} cachePolicy="memory" />;
}
