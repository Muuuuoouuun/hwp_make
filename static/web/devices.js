"use strict";
// Linking a desktop app to this account, and managing linked devices.
const deviceState = { code: null, busy: false, loading: 0 };
const planDate = (seconds) =>
  new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" }).format(
    new Date(seconds * 1000),
  );
function readDeviceHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has("device")) return;
  // Kept in memory so signing in first does not lose the request.
  deviceState.code = params.get("device") || "";
  history.replaceState(null, "", location.pathname);
}
function resetDeviceUI() {
  deviceState.loading++;
  $("device-dialog").close();
  $("device-list").replaceChildren();
  $("device-plan").textContent = "";
  clearDeviceRequest();
}
function clearDeviceRequest() {
  $("device-request").hidden = true;
  $("device-request").dataset.code = "";
  $("device-form").hidden = false;
  $("device-code").value = "";
}
function openPendingDevice() {
  if (deviceState.code === null || !state.user) return;
  const code = deviceState.code;
  deviceState.code = null;
  openDevices(code);
}
async function openDevices(code = "") {
  if (!state.user) return;
  message("device-feedback", "");
  message("device-error", "");
  clearDeviceRequest();
  if (!$("device-dialog").open) $("device-dialog").showModal();
  $("device-code").value = code;
  loadDevices();
  if (code) await findDevice(code);
  else $("device-code").focus();
}
async function findDevice(code) {
  message("device-feedback", "");
  message("device-error", "");
  try {
    const link = await api(`/api/device-links/${encodeURIComponent(code)}`);
    $("device-request").dataset.code = link.code;
    $("device-request-name").textContent = link.name;
    $("device-request-code").textContent = link.code;
    $("device-form").hidden = true;
    $("device-request").hidden = false;
    $("device-approve").focus();
  } catch (error) {
    message("device-error", error.message);
  }
}
async function decideDevice(decision) {
  if (deviceState.busy) return;
  deviceState.busy = true;
  $("device-approve").disabled = $("device-deny").disabled = true;
  message("device-error", "");
  try {
    const code = $("device-request").dataset.code;
    await api(`/api/device-links/${encodeURIComponent(code)}/${decision}`, {
      method: "POST",
    });
    clearDeviceRequest();
    message(
      "device-feedback",
      decision === "approve"
        ? "연결을 승인했습니다. 앱으로 돌아가면 몇 초 안에 로그인됩니다."
        : "연결 요청을 거절했습니다.",
    );
  } catch (error) {
    message("device-error", error.message);
  } finally {
    deviceState.busy = false;
    $("device-approve").disabled = $("device-deny").disabled = false;
  }
}
async function loadDevices() {
  const run = ++deviceState.loading;
  try {
    const [me, devices, cloud] = await Promise.all([
      api("/api/me"),
      api("/api/devices"),
      api("/api/cloud-usage"),
    ]);
    if (run !== deviceState.loading) return;
    $("device-plan").textContent = me.premium.active
      ? `Premium 이용 중 · ${planDate(me.premium.until)}까지`
      : me.premium.until
        ? `Premium 이용 기간이 끝났습니다 · ${planDate(me.premium.until)}`
        : "Premium 이용권이 없습니다. 기본 변환은 그대로 쓸 수 있어요.";
    $("cloud-usage").hidden = $("cloud-erase").hidden = !cloud.exams;
    $("cloud-usage").textContent =
      `동기화한 시험지 ${cloud.exams}개 · ${Math.max(0.1, cloud.bytes / 1048576).toFixed(1)}MB 사용`;
    $("cloud-erase").textContent = "서버의 시험지 모두 지우기";
    delete $("cloud-erase").dataset.confirm;
    $("device-count").textContent =
      `${devices.items.length} / ${devices.limit}대`;
    $("device-list").innerHTML = devices.items.length
      ? devices.items
          .map(
            (device) =>
              `<div class="device-row"><div><strong>${escapeHTML(device.name)}</strong><p>마지막 확인 ${escapeHTML(dateText(device.seen))}</p></div><button type="button" class="plain danger" data-device="${escapeHTML(device.id)}" aria-label="${escapeHTML(device.name)} 연결 해제">연결 해제</button></div>`,
          )
          .join("")
      : "<p>연결한 앱이 없어요.</p>";
  } catch (error) {
    if (run === deviceState.loading) message("device-error", error.message);
  }
}
$("cloud-erase").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (button.dataset.confirm !== "yes") {
    button.dataset.confirm = "yes";
    button.textContent = "한 번 더 눌러 모두 지우기";
    return;
  }
  button.disabled = true;
  message("device-error", "");
  try {
    await api("/api/cloud-usage", { method: "DELETE" });
    message(
      "device-feedback",
      "서버의 시험지를 모두 지웠습니다. 각 PC에 있는 시험지는 그대로이고, 동기화는 꺼집니다.",
    );
    await loadDevices();
  } catch (error) {
    message("device-error", error.message);
  } finally {
    button.disabled = false;
  }
});
$("open-devices").addEventListener("click", () => openDevices());
$("close-devices").addEventListener("click", () => $("device-dialog").close());
$("device-form").addEventListener("submit", (event) => {
  event.preventDefault();
  findDevice($("device-code").value.trim());
});
$("device-approve").addEventListener("click", () => decideDevice("approve"));
$("device-deny").addEventListener("click", () => decideDevice("deny"));
$("device-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-device]");
  if (!button) return;
  if (button.dataset.confirm !== "yes") {
    button.dataset.confirm = "yes";
    button.textContent = "한 번 더 눌러 해제";
    return;
  }
  button.disabled = true;
  message("device-error", "");
  try {
    await api(`/api/devices/${button.dataset.device}`, { method: "DELETE" });
    message(
      "device-feedback",
      "연결을 해제했습니다. 그 기기가 다음에 인터넷으로 확인할 때 로그아웃됩니다.",
    );
    await loadDevices();
  } catch (error) {
    message("device-error", error.message);
    button.disabled = false;
  }
});
window.addEventListener("hwp-session-change", () => {
  resetDeviceUI();
  // app.js sets state.user right after this event.
  setTimeout(openPendingDevice, 0);
});
window.addEventListener("hashchange", () => {
  readDeviceHash();
  openPendingDevice();
});
readDeviceHash();
