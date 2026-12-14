"use client";

export default function CppCompileSettings({ cp, onChange, Row, Switch, selectClassName }) {
  return (
    <>
      <Row label="C++ 优化等级" hint="-O0 编译更快。测试程序运行速度时建议选 -O2。">
        <select
          aria-label="C++ 优化等级"
          className={selectClassName}
          value={cp.cppOptimization}
          onChange={(event) => onChange({ cppOptimization: event.target.value })}
        >
          <option value="O0">-O0 快速（默认）</option>
          <option value="O1">-O1 平衡</option>
          <option value="O2">-O2 评测</option>
        </select>
      </Row>
      <Row label="空闲预热" hint="空闲时准备 C++ 编译器和预编译头，减少首次运行等待。">
        <Switch label="空闲预热" checked={cp.cppPrewarm} onChange={(enabled) => onChange({ cppPrewarm: enabled })} />
      </Row>
      <Row
        label="预测性编译"
        hint={cp.autoCheck
          ? "停止输入且自动检查通过后，提前编译 C++ 代码，不运行程序。会增加后台资源消耗。"
          : "自动检查已关闭，预测性编译暂停。重新开启自动检查后按此设置生效。"}
      >
        <Switch label="预测性编译" checked={cp.predictiveCompile} onChange={(enabled) => onChange({ predictiveCompile: enabled })} />
      </Row>
    </>
  );
}
