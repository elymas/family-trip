// 카카오맵 표시. 키는 잠금 해제 뒤 복호화된 데이터에서만 받는다.
let sdk;
let map;
let host; // 지도가 그려진 요소. 여행을 바꾸면 새로 만든다.
let drawn = [];
let popup;

function load(key) {
  if (!key) return Promise.reject(new Error("카카오맵 키 없음"));
  sdk ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false`;
    const fail = () => { sdk = null; reject(new Error("카카오맵 SDK 로드 실패")); };
    const timer = setTimeout(fail, 15_000); // SDK 내부 스크립트가 막히면 콜백도 오류도 오지 않는다
    script.onload = () => kakao.maps.load(() => { clearTimeout(timer); resolve(); });
    script.onerror = fail;
    document.head.append(script);
  });
  return sdk;
}

/** layers: [{ path: [id], badges: Map(id → 번호), color, day }] */
export async function showDay(element, key, places, layers, { focusId, popup: popupHtml }) {
  await load(key);
  const at = (id) => new kakao.maps.LatLng(places[id].lat, places[id].lng);

  if (host !== element) {
    host = element;
    element.replaceChildren();
    map = new kakao.maps.Map(element, { center: at(layers[0].path[0]), level: 7 });
    map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
    kakao.maps.event.addListener(map, "click", () => popup?.setMap(null));
    new ResizeObserver(() => map.relayout()).observe(element);
  }
  map.relayout(); // 숨은 탭에서 만들어졌으면 크기를 다시 잰다

  popup?.setMap(null);
  for (const item of drawn) item.setMap(null);
  drawn = [];

  const openPopup = (id) => {
    popup?.setMap(null);
    const content = document.createElement("div");
    content.className = "map-popup";
    content.innerHTML = popupHtml(places[id]);
    popup = new kakao.maps.CustomOverlay({ position: at(id), content, yAnchor: 1, zIndex: 50, clickable: true });
    popup.setMap(map);
    // 핀을 가운데보다 100px 아래에 두어 팝업 윗부분이 잘리지 않게 한다
    const projection = map.getProjection();
    const { x, y } = projection.containerPointFromCoords(at(id));
    map.setCenter(projection.coordsFromContainerPoint(new kakao.maps.Point(x, y - 100)));
  };

  const bounds = new kakao.maps.LatLngBounds();
  const pinned = new Set();
  for (const { path, badges, color, day } of layers) {
    drawn.push(new kakao.maps.Polyline({
      path: path.map(at), strokeWeight: 4, strokeColor: color, strokeOpacity: 0.75, strokeStyle: "solid",
    }));
    for (const [id, badge] of badges) {
      if (pinned.has(id)) continue;
      pinned.add(id);
      bounds.extend(at(id));
      const pin = document.createElement("button");
      pin.className = `pin ${badge === "대안" ? "alt" : ""}`;
      pin.style.setProperty("--day", badge === "숙소" ? "#24463c" : color);
      pin.textContent = layers.length > 1 && /^\d/.test(badge) ? `${day}-${badge}` : badge;
      pin.title = places[id].name;
      pin.setAttribute("aria-label", `${badge} ${pin.title}`);
      pin.addEventListener("click", () => openPopup(id));
      drawn.push(new kakao.maps.CustomOverlay({
        position: at(id), content: pin, yAnchor: 0.5, zIndex: badge === "대안" ? 10 : 20, clickable: true,
      }));
    }
  }
  for (const item of drawn) item.setMap(map);
  if (focusId) openPopup(focusId);
  else map.setBounds(bounds, 42, 48, 42, element.clientWidth < 340 ? 26 : 48);
}
