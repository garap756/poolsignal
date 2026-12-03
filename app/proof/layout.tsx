import type { ReactNode } from "react";
import SolanaProviders from "../components/SolanaProviders";

export default function ProofLayout({ children }: { children: ReactNode }) {
  return <SolanaProviders>{children}</SolanaProviders>;
}
