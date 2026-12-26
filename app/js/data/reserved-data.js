export const _reserved = [
 {
  "id": "reserved-wireless-mouse",
  "brand": "WEIKAV",
  "model": "无线鼠标（预留位）",
  "displayName": "无线鼠标 · 预留",
  "transport": "24g",
  "image": null,
  "keyCount": 0,
  "capabilities": {
   "battery": true,
   "lighting": true,
   "keymap": false,
   "macros": false,
   "advancedKeys": false
  },
  "battery": {
   "strategy": "notify",
   "defaultPollSec": 120
  },
  "status": "planned",
  "note": "电量走 0xFA / 0x02 通知推送，无需高频轮询；接入时补充 HID 过滤与协议模块即可。"
 },
 {
  "id": "reserved-receiver",
  "brand": "WEIKAV",
  "model": "无线接收器 / 座充（预留位）",
  "displayName": "接收器 · 预留",
  "transport": "usb",
  "image": null,
  "keyCount": 0,
  "capabilities": {
   "battery": true,
   "lighting": false,
   "keymap": false,
   "macros": false,
   "advancedKeys": false
  },
  "battery": {
   "strategy": "custom",
   "defaultPollSec": 300
  },
  "status": "planned",
  "note": "通过设备档案里的 battery.read 自定义读取函数扩展电量来源。"
 }
];
