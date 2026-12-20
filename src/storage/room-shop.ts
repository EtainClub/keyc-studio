import { collection, getDocs } from 'firebase/firestore/lite';
import { httpsCallable } from 'firebase/functions';
import { firestore, functions } from './firebase';
import { fetchWallet } from './wallet';

export type Stock = { owned: number; receipts: { opId: string; at: number }[] };
export type Shop = { balance: number; stock: Record<string, Stock> };

export async function loadShop(uid: string): Promise<Shop> {
  const [wallet, inventory] = await Promise.all([
    fetchWallet(uid), getDocs(collection(firestore(), 'users', uid, 'inventory')),
  ]);
  return {
    balance: wallet?.balance ?? 0,
    stock: Object.fromEntries(inventory.docs.map(d => [d.id, d.data() as Stock])),
  };
}

export async function order(itemId: string, opId: string, cancel: boolean) {
  const call = httpsCallable<{itemId: string; opId: string; cancel: boolean}, Stock & { balance: number }>(
    functions(), 'purchaseRoomItem',
  );
  return (await call({ itemId, opId, cancel })).data;
}
