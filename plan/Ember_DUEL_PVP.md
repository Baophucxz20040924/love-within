# Ember Duel PvP Plan

## Goal

Cho hai thành viên Dark Within đấu Ember Duel trực tiếp bằng bộ bài và Formation đã snapshot, giữ server authoritative, không dùng lại state của Scam Game.

## Phase 1: Match Domain

- Tạo `CardGameMatch` riêng với `matchId`, `ruleVersion`, `status`, `playerA`, `playerB`, `turnOwner`, `state`, `createdAt`, `lastActionAt`, `endedAt`.
- Lưu đầy đủ engine state một lần trong match document, dùng optimistic revision/CAS cho mỗi action.
- Snapshot deck, card level và Formation của mỗi bên khi trận bắt đầu.
- Không cho sửa deck hoặc preset sau khi snapshot.

## Phase 2: Challenge Flow

- `POST /friends/cards/pvp/challenges` tạo lời mời tới một friends member.
- `GET /friends/cards/pvp/challenges` trả lời mời đang chờ và lời mời đã gửi.
- `POST /friends/cards/pvp/challenges/:id/accept` tạo match từ hai snapshot.
- `POST /friends/cards/pvp/challenges/:id/decline` đóng lời mời.
- Kiểm tra friendship, block list, onboarded state và mỗi bên chỉ có một PvP match active.

## Phase 3: Turn API

- `GET /friends/cards/pvp/:matchId` trả view theo perspective người gọi.
- `POST /friends/cards/pvp/:matchId/action` nhận cùng `Action` union của engine.
- Chỉ side đang giữ lượt được action.
- `Formation Phase`, `Move`, `Swap`, `Main Phase` và `End Turn` dùng cùng luật v7.
- Mỗi action có `operationId`, `expectedRevision` và idempotent receipt.
- Khi hết lượt, server trả state mới của đối thủ mà không lộ hand/deck/trap identity.

## Phase 4: Realtime

- Dùng kênh realtime hiện có để phát `match.updated` và `challenge.updated`.
- Polling fallback khi tab bị background hoặc realtime bị gián đoạn.
- Client luôn refetch state sau reconnect và bỏ event cũ theo revision.

## Phase 5: UI/UX

- Hub thêm mục `Đấu với bạn bè` và danh sách friends đủ điều kiện.
- Mỗi challenge cho phép chọn deck và Formation preset trước khi gửi.
- Battle dùng cùng board component AI, đổi nhãn đối thủ thành display name và bỏ narration AI.
- Hiển thị trạng thái `Đang chờ đối thủ`, `Lượt của bạn`, `Đối thủ đang đi` và expiry.
- Mobile ưu tiên bottom sheet cho chọn đối thủ, preset và xác nhận thách đấu.

## Phase 6: Verification

- Unit test CAS, idempotency, stale revision, block/friendship checks và perspective redaction.
- Engine integration test cho hai player cùng Formation khác nhau.
- Browser test challenge, accept, Formation snapshot, action exchange, reconnect và match end.
- Chạy backend `49+` card-game tests, typecheck, frontend build và browser gate.
