import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { STEER_ROUNDS, listFunkySteers, setFunkySteer, stopFunkySteer, type SteerPlayer } from '../services/opsFunkySteer.service.js';
import { AppError, Errors } from '../utils/errors.js';

/**
 * Operator-only command: the Funky Ember wheel avoids one player for their next 10 to 15 rounds (plan/cli-ember.md, mục 9).
 *   npm run funky:steer -- set <email|name> [rounds]      # in backend/
 *   node dist/commands/funky-steer.js set <email|name>    # in the production container
 * Works on the database of MONGODB_URI, which it prints first.
 */
const USAGE = `Cách dùng:
  set <email hoặc tên> [số vòng ${STEER_ROUNDS.min}-${STEER_ROUNDS.max}]   né cửa người này đặt; bỏ trống số vòng thì lấy ngẫu nhiên
  stop <email hoặc tên>                  dừng né, kể cả vòng đang mở cược
  list                                   ai đang bị né, đã qua mấy vòng, thu về bao nhiêu Ember
Tên có dấu cách thì đặt trong ngoặc kép.`;
const STATUS = { running: 'đang chạy', done: 'đã xong', stopped: 'đã dừng' } as const;
const ember = (value: number) => value.toLocaleString('vi-VN');
const nameOf = (player: SteerPlayer) => `${player.displayName} <${player.email}>`;

async function run([action, who, count, ...rest]: string[]): Promise<string> {
  if (action === 'set' && who && !rest.length) {
    const { player, rounds } = await setFunkySteer(who, count === undefined ? undefined : Number(count));
    return `${nameOf(player)}: Funky Ember sẽ né trong ${rounds} vòng tới mà người này có đặt cược, tính từ vòng mở sau lúc này.`;
  }
  if (action === 'stop' && who && count === undefined) {
    const { player, stopped } = await stopFunkySteer(who);
    return `${nameOf(player)}: ${stopped ? 'đã dừng né.' : 'không có chỉ định nào đang chạy.'}`;
  }
  if (action === 'list' && who === undefined) {
    const rows = await listFunkySteers();
    if (!rows.length) return 'Chưa chỉ định ai.';
    return rows.map(row => `${row.player ? nameOf(row.player) : '(tài khoản đã xóa)'}: ${STATUS[row.status]}, ${row.played}/${row.rounds} vòng. Cược ${ember(row.staked)}, trả ${ember(row.paid)}, thu về ${ember(row.staked - row.paid)} Ember.`).join('\n');
  }
  throw Errors.badRequest(USAGE);
}

async function main(): Promise<void> {
  try {
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10_000, autoIndex: false, maxPoolSize: 2 });
    console.log(`Cơ sở dữ liệu: ${mongoose.connection.name} tại ${mongoose.connection.host}`);
    console.log(await run(process.argv.slice(2)));
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch((error: unknown) => {
  // Only our own messages: a driver error can carry the connection string.
  console.error(error instanceof AppError ? error.message : `Không chạy được (${(error as Error)?.name ?? 'lỗi lạ'}). Kiểm tra MONGODB_URI và kết nối.`);
  process.exitCode = 1;
});
