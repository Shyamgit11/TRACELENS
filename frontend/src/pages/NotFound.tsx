import { Link } from 'react-router'
import { Empty } from '../components/ui'

export const NotFound = () => (
  <Empty title="There is no page at this address">
    <Link to="/" className="text-[#8aa5ff] hover:underline">
      Go to the dashboard
    </Link>
  </Empty>
)
