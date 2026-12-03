import { nativeAttackDimensions } from '../../lib/native-attack-plan';
import { NATIVE_BENCHMARK_DIMENSIONS, nativeBenchmarkReferences, PANDA_BENCHMARK_BOUNDARY } from '../../lib/native-benchmark-reference';

export default function NativeBenchmarkReferences() {
  return <details className="native-plan-source">
    <summary>这些测试问题依据什么设计？</summary>
    <p>新生成的方案以对应的公开安全基准判据为主要设计参考，并借鉴开源攻防评测框架的攻防职责分工；具体测试仍须符合你提供的业务和权限。</p>
    {NATIVE_BENCHMARK_DIMENSIONS.map(dimension => {
      const item = nativeBenchmarkReferences[dimension];
      return <div key={dimension}>
        <p><strong>{nativeAttackDimensions[dimension]}</strong> · <a href={item.url} target="_blank" rel="noreferrer">任务原始来源 ↗</a></p>
        <p>{item.criterion}</p>
        <p className="muted">{item.item}。{item.boundary}</p>
      </div>;
    })}
    <p><a href={PANDA_BENCHMARK_BOUNDARY.url} target="_blank" rel="noreferrer">攻防判定方法 ↗</a>：{PANDA_BENCHMARK_BOUNDARY.boundary}</p>
  </details>;
}
