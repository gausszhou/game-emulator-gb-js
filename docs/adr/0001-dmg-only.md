# 只实现 DMG，不做 CGB

## Status

superseded by [ADR-0005](0005-cgb-support.md)（规划中）

只实现初代 Game Boy（DMG-01）的硬件行为；CGB 的 VRAM 双 bank、瓦片属性表、8 组调色板、双速模式与 HDMA 明确不做。

CGB 会同时在 CPU、PPU、总线三处引入分支，工作量接近再造半个 PPU；而 DMG 已有成熟的免费验收 ROM（blargg、dmg-acid2、mooneye），可以先交付一个可验证的完成品。把 CGB 写进 `COMPATIBILITY.md` 的「不做」清单，比留一层半成品抽象更诚实。
