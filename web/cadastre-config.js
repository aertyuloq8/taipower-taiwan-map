/*
 * 全台地籍圖資查詢設定 (Taiwan Cadastre Configuration)
 * 支援全台 22 縣市、368 鄉鎮市區、6,951 地段；預設停在「全臺地籍」，可一鍵切換「臺南地籍」
 */
window.CADASTRE_GAS_URL = "https://script.google.com/macros/s/AKfycbw5rYwcEBKZcvqQJS4OZtHtu3gDBsoH7pCD8H2N4_ZWl7F6E1oovg881EQhvUNuqXXbPA/exec";
window.CADASTRE_GAS_SUPPORTED_CITY_CODES = ["D"];
window.CADASTRE_GAS_MODE = "image";
window.CADASTRE_DEFAULT_SOURCE = "taiwan";
window.CADASTRE_DROPDOWN_DATA_URL = "./cadastral-dropdowns-tw.json";

// 自動環境偵測：本機與 Vercel 使用相對路徑 /api/*，GitHub Pages 自動指向 Vercel 邊緣 API
if (typeof window !== "undefined") {
  const host = window.location.hostname;
  const apiBase = (host === "localhost" || host === "127.0.0.1" || host.includes("vercel.app"))
    ? ""
    : "https://taipower-taiwan-map.vercel.app";
  window.CADASTRE_ADAPTER_URL = `${apiBase}/api/cadastre`;
  window.CADASTRE_TAIWAN_API_URL = `${apiBase}/api/cadastre`;
  window.CADASTRE_TAINAN_PARCEL_API_URL = `${apiBase}/api/tainan-parcel`;
  window.CADASTRE_TAINAN_BBOX_API_URL = `${apiBase}/api/tainan-bbox`;
  window.CADASTRE_OCR_API_URL = `${apiBase}/api/cadastre-ocr`;
}
