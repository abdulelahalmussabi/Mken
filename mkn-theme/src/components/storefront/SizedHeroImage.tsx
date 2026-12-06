import Image from "next/image";

export function SizedHeroImage({
  src,
  alt,
  priority = false,
}: {
  src: string;
  alt: string;
  priority?: boolean;
}) {
  const normalized = src.startsWith("assets/") ? `/${src}` : src;
  const className = "w-full h-64 object-cover rounded-2xl";
  const optimizable =
    normalized.startsWith("/") || normalized.startsWith("https://images.unsplash.com/");

  if (optimizable && !normalized.startsWith("/api/")) {
    return (
      <Image
        src={normalized}
        alt={alt}
        width={800}
        height={512}
        priority={priority}
        fetchPriority={priority ? "high" : "auto"}
        sizes="(max-width: 1024px) 100vw, 480px"
        className={className}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={normalized}
      alt={alt}
      width={800}
      height={512}
      fetchPriority={priority ? "high" : "low"}
      className={className}
    />
  );
}
