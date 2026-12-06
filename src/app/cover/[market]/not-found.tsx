import { Footer } from "@/components/Footer";
import { PoolNotFound } from "@/components/PoolNotFound";
import { TopBar } from "@/components/TopBar";

/** /cover/<not an address>: a real 404 that says "Pool not found" (the page calls notFound() before reading anything). */
export default function CoverNotFound() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1040px] px-4 pb-4 pt-8 sm:px-6">
        <PoolNotFound />
      </main>
      <Footer />
    </>
  );
}
