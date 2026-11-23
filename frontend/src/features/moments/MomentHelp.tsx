import { FeatureHelp } from '../../components/FeatureHelp';
import { formatDay } from '../../lib/format';
import type { MomentRewardSummary } from './api';

export function MomentHelp({ reward, legacy = false }: { reward?: MomentRewardSummary; legacy?: boolean }) {
  return <FeatureHelp title="Trợ giúp Khoảnh khắc">
    <section><h3>Chụp và xem ảnh</h3><p>Mỗi người một ảnh mỗi ngày, sau thông báo bất ngờ. Cả hai chụp trong ngày để xem ảnh của nhau và giữ chuỗi. Chụp sau 30 phút đầu vẫn giữ chuỗi, nhưng có thể không đủ điều kiện thưởng đúng giờ.</p>{legacy && <p>Ngày theo lịch cũ chỉ để xem; ảnh và Story vẫn được giữ. Lịch một lần mỗi ngày bắt đầu từ ngày địa phương tiếp theo.</p>}</section>
    <section><h3>Thưởng của ngày đang xem</h3>{reward?.policyVersion === 2
      ? <><p>Ảnh hợp lệ đầu ngày nhận 10 Xu cơ bản, kể cả sau 30 phút. Cả hai đăng trong 30 phút đầu: thêm 10 Xu/người, tối đa 20 Xu/người/ngày.</p><p>Xu tự cộng vào ví; nhiệm vụ nhận thêm 5 EXP chung, không thêm Xu.</p></>
      : reward?.policyVersion === 1 ? <p>Ngày này dùng chính sách cũ: cả hai chụp trong 30 phút đầu để đủ điều kiện nhận tổng 40 Xu (20 Xu mỗi người) qua Nhiệm vụ. Sau đó vẫn chụp được trong ngày để giữ chuỗi.</p>
        : <p>Phần thưởng được xác nhận theo chính sách của ngày, không suy ra từ ảnh xem trước.</p>}
      {reward && <p>Chính sách thưởng mới áp dụng từ {formatDay(reward.effectiveDate)}; lịch sử cũ không bị tính lại.</p>}
    </section>
    <section><h3>Hạn giờ và trạng thái</h3><p>Ảnh tính đúng giờ khi máy chủ nhận bài đăng trước hạn thưởng. “Ảnh đã lưu” không có nghĩa “đã nhận Xu”. Nếu đang xử lý hoặc chưa rõ kết quả, chọn Kiểm tra lại thay vì đăng lại.</p><p>Chuỗi ảnh cần cả hai chụp trong ngày, độc lập với chuỗi thưởng điểm danh.</p></section>
  </FeatureHelp>;
}
