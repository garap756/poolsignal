import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
async function main() {
  const endpoints = [
    "https://solana-devnet.g.alchemy.com/v2/demo",
    "https://rpc.ankr.com/solana_devnet",
    "https://devnet.solana.com",
  ];
  const kp = Keypair.generate();
  console.log("keypair:", kp.publicKey.toBase58());
  for (const url of endpoints) {
    try {
      const c = new Connection(url, "confirmed");
      const sig = await c.requestAirdrop(kp.publicKey, LAMPORTS_PER_SOL);
      console.log(url, "-> AIRDROP OK:", sig);
      await c.confirmTransaction(sig, "confirmed");
      console.log(url, "-> CONFIRMED");
      break;
    } catch (e) {
      console.log(url, "-> FAIL:", e instanceof Error ? e.message.slice(0, 160) : e);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
