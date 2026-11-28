import { Component } from 'react';
import ErrorPage from '../pages/ErrorPage';

export default class ErrorBoundary extends Component {
  state = { crashed: false };

  // A flag, not the error itself: code can throw null or undefined.
  static getDerivedStateFromError() {
    return { crashed: true };
  }

  // The router is unmounted while crashed, so the browser's Back button needs its own listener.
  componentDidMount() {
    window.addEventListener('popstate', this.reset);
  }

  componentWillUnmount() {
    window.removeEventListener('popstate', this.reset);
  }

  reset = () => this.setState({ crashed: false });

  render() {
    return this.state.crashed ? <ErrorPage code={500} /> : this.props.children;
  }
}
