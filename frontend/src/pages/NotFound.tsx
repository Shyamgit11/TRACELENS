import { Link } from 'react-router'
import { Empty } from '../components/ui'

export const NotFound = () => (
  <Empty title="There is no page at this address">
    <Link to="/" className="text-accent hover:underline">
      Go to the command centre
    </Link>
  </Empty>
)
