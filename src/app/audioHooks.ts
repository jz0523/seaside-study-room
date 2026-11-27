/**
 * M5 批次 A 的测试钩子（音频）：读混音器的状态（无头浏览器里听不到声音，端到端测试读这里）、把一层拨到接近结尾（看交叉淡化）。
 */
import { type AudioInfo, type LayerName, type Mixer } from "../audio/mixer";

declare global {
  interface Window {
    /** 混音器的状态：阶段、AudioContext 的状态、当前房间、当前曲目、各 gain 的目标值和实际值、海浪低通的频率、每个 <audio> 元素在不在播、音效表的调用和请求次数。 */
    __audio(): AudioInfo;
    /** 把 layer 正在播的元素拨到离结尾 seconds 秒（看交叉淡化 / 接缝）；时长还不知道时返回 false。 */
    __audioSeek(layer: LayerName, seconds: number): boolean;
  }
}

export function installAudioHooks(mixer: Mixer): () => void {
  window.__audio = () => mixer.info();
  window.__audioSeek = (layer, seconds) => mixer.seekNearEnd(layer, seconds);
  return () => {
    delete (window as unknown as Record<string, unknown>).__audio;
    delete (window as unknown as Record<string, unknown>).__audioSeek;
  };
}
