// استعادة العمليات المالية بعد الأعطال: node tests/recovery.test.js
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { creditDeposit, walletKeyFor } from "../utils/walletService.js";

const mongod = await MongoMemoryServer.create();
try {
  await mongoose.connect(mongod.getUri("recovery"));
  await Promise.all([Wallet.init(), WalletTransaction.init()]);
  const deposit = { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(), amountPiast: 1000, paymentRef: "DEP-R-1" };
  const create = WalletTransaction.create.bind(WalletTransaction);
  WalletTransaction.create = async () => { throw new Error("ledger down"); };
  await assert.rejects(() => creditDeposit({ depositRequest: deposit }));
  WalletTransaction.create = create;
  await Promise.allSettled([1, 2, 3].map(() => creditDeposit({ depositRequest: deposit })));
  await creditDeposit({ depositRequest: deposit });
  const wallet = await Wallet.findOne({ key: walletKeyFor(deposit.userId) });
  assert.equal(wallet.availableBalance, 1000);
  assert.equal(await WalletTransaction.countDocuments({ relatedDeposit: deposit._id }), 1);
  console.log("recovery tests passed");
} finally {
  await mongoose.disconnect();
  await mongod.stop();
}
