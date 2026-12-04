import { cn } from "@/lib/utils";

/**
 * The real "how to create a merchant account" walkthrough. Native <video>
 * with a poster and no autoplay (it has narration); styled to match the
 * OperationDemo frame so the two media blocks feel like one system.
 */
export function AccountVideo({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-4xl overflow-hidden rounded-2xl bg-navy shadow-[0_40px_90px_-40px_rgba(15,42,68,0.7)] ring-1 ring-white/10",
        className,
      )}
    >
      <video
        className="aspect-video w-full bg-navy"
        controls
        preload="metadata"
        playsInline
        poster="/videos/create-merchant-account-poster.jpg"
      >
        <source src="/videos/create-merchant-account.mp4" type="video/mp4" />
        <p className="p-6 text-sm text-mist">
          Your browser can&apos;t play this video.{" "}
          <a className="text-gold underline" href="/videos/create-merchant-account.mp4">
            Download it instead
          </a>
          .
        </p>
      </video>
    </div>
  );
}
