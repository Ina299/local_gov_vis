// 旧 import:funding も決算本体と財源内訳を同じ調査表から一括更新する。
import { refreshFinance } from './finance/load.js';

await refreshFinance('prefecture');
await refreshFinance('municipal');
