# PPU 模式逐 dot，像素逐行

## Status

proposed

PPU 按 dot 推进 LCD 模式（0/1/2/3）、LY/LYC 与 STAT 中断，并在每行 mode 3 结束时用当时的寄存器一次性合成整行像素；不做 BG FIFO 与 mid-scanline 精确渲染。

逐行合成足以通过 `dmg-acid2`（它测的是静态帧的窗口、精灵优先级、10 精灵上限与调色板），而逐 dot 推进模式能保住 STAT/LY 中断与 VRAM/OAM 访问阻塞这些游戏真正依赖的时序。代价是同一扫描线内部修改 SCX/SCY 不会回写已画出的像素，这一偏差写进 `COMPATIBILITY.md`。

上游依据：dmg-acid2 的 README 明言「a simple line based renderer is sufficient」，它不是 T-cycle 精度测试，也不会在 mode 3 内写寄存器。
