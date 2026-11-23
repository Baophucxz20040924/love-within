import { FeatureHelp } from '../../components/FeatureHelp';

export function GameHelp({ board = false }: { board?: boolean }) {
  return <FeatureHelp title={board ? 'Trợ giúp bảng xếp hạng' : 'Trợ giúp cách chơi'}>
    {!board && <>
      <section><h3>Hai ô, hai việc khác nhau</h3><p><strong>Nhắn cho nhân vật</strong> để trò chuyện. Khi có thông tin giả lập, điền vào <strong>Đáp án nhận tiền</strong> rồi chọn Nộp đáp án. Ô đáp án không gửi tin nhắn cho nhân vật.</p></section>
      <section><h3>Một ván chơi</h3><p>Kịch bản ngẫu nhiên có 2–3 bước: ngân hàng, giấy tờ hoặc khôi phục mạng xã hội hư cấu. Hoàn thành các bước nhận tối đa 600$ cơ bản; thắng ván thêm 30–150$ may mắn.</p><p>Mỗi ván tối đa 15 phút từ lúc bắt đầu, tải lại không đặt lại giờ. Dừng, thua hoặc hết giờ vẫn giữ tiền đã xác nhận, nhưng không có bonus thắng.</p></section>
      <section><h3>Trò chuyện</h3><p>Giữ lòng tin để nhân vật chia sẻ thông tin. Cảm xúc không đồng nghĩa với thắng/thua; nhân vật có thể chủ động kết thúc cuộc trò chuyện.</p></section>
    </>}
    <section><h3>Kỷ lục một ván, không cộng dồn</h3><p>BXH lấy số tiền cao nhất của một ván đã kết thúc, gồm bonus. Ví dụ 650$ rồi 720$ thì kỷ lục là 720$, không phải 1.370$. Ván thua hoặc dừng cũng có thể lập kỷ lục.</p><p>Xếp theo kỷ lục, rồi số ván thắng. Bằng cả hai thì đồng hạng. Kết quả cập nhật khi ván kết thúc.</p></section>
    <section><h3>Riêng tư và tiền giả lập</h3><p>Bạn bè đã kết bạn xem được kỷ lục và số ván thắng, không xem được nhân vật hay tin nhắn. Chat được gửi tới dịch vụ AI đã cấu hình; không nhập dữ liệu thật. $ chỉ dùng trong game, không quy đổi thành tiền thật.</p></section>
  </FeatureHelp>;
}
