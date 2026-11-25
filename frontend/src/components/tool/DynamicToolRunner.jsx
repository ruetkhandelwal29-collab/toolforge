import ToolExecutionWorkspace from './ToolExecutionWorkspace'

export default function DynamicToolRunner({ tool, onClose }) {
  return <ToolExecutionWorkspace tool={tool} onClose={onClose} />
}
