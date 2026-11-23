import { FeatureHelp } from '../../components/FeatureHelp';
import { formatDay } from '../../lib/format';
import type { CheckinStatus } from '../../lib/types';

export function QuestHelp({ status }: { status?: CheckinStatus }) {
  const reward = status?.reward;
  return <FeatureHelp title="Trợ giúp nhiệm vụ và điểm danh">
    <section><h3>Điểm danh và Xu</h3>
      {!reward ? <p>Thưởng theo chính sách của từng ngày. Xem số thực nhận trong lịch sử ví.</p>
        : reward.policyVersion === 1 ? <p>Ngày này dùng thưởng điểm danh cá nhân và nhiệm vụ theo mức cũ. Chính sách đủ đôi bắt đầu từ {formatDay(reward.effectiveDate)}; lịch sử trước đó giữ nguyên.</p>
          : <><p>Cả hai điểm danh trong ngày để mỗi người nhận 5 Xu cơ bản, cộng thưởng chuỗi chung: ngày 1 là 5 Xu/người, ngày 2 là 6, ngày 3 là 7… Thiếu một ngày đủ đôi thì bắt đầu lại.</p><p>Áp dụng từ {formatDay(reward.effectiveDate)}, không cộng bù ngày cũ. Xu tự cộng khi đủ điều kiện; nếu đang xử lý, không cần điểm danh lại.</p></>}
    </section>
    <section><h3>Xu và EXP</h3><p>EXP giúp tăng cấp chung.</p>{reward?.policyVersion === 2 && <p>Mỗi lần điểm danh nhận 5 EXP; nhiệm vụ điểm danh đủ đôi nhận thêm 5 EXP chung, không cộng thêm Xu. Nhiệm vụ Khoảnh khắc cũng chỉ nhận EXP; Xu ảnh được tự cộng riêng.</p>}<p>Các nhiệm vụ có thưởng Xu chung sẽ chia đều vào hai ví. Lịch sử ví cho biết số Xu bạn thực nhận. Nước và các nhiệm vụ khác giữ nguyên thưởng.</p></section>
    <section><h3>Uống nước</h3><p>Hai bạn cần thống nhất mục tiêu. Lượt uống nước cần được người ấy duyệt mới tính vào tiến độ. Bạn có thể nhập thủ công, kèm ảnh minh chứng hoặc không ảnh; ảnh minh chứng không gửi tới AI.</p></section>
  </FeatureHelp>;
}
