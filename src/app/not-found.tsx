import Link from "next/link";

export default function NotFound() {
  return (
    <section className="panel mx-auto mt-10 max-w-lg rounded-3xl p-8 text-center">
      <p className="text-xs uppercase tracking-[0.18em] text-rain">RainPeg</p>
      <h1 className="mt-2 font-serif text-4xl text-foam">Page not found</h1>
      <p className="mt-3 text-sm text-mist">That path is not a cover, a pool, or a receipt.</p>
      <Link href="/" className="focus-ring mt-6 inline-flex rounded-full bg-foam px-4 py-2 text-sm font-semibold text-ink">
        Back to the cover
      </Link>
    </section>
  );
}
