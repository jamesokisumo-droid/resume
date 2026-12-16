import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

function formatReadableError(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed.error) {
      if (parsed.error.includes('Quota exceeded')) {
        return 'Your Firestore daily quota was reached. Quota resets at midnight Pacific time.';
      }
      if (parsed.error.toLowerCase().includes('permission')) {
        return `Permission denied while running "${parsed.operationType || 'database'}" on ${parsed.path || 'your library'}. Try signing in again with a verified Google account.`;
      }
      return parsed.error;
    }
  } catch {
    // Not JSON
  }
  return raw || 'An unexpected error occurred.';
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: formatReadableError(error.message),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application error boundary caught:', error, info);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="isolate relative min-h-screen bg-[#FAF8F5] flex items-center justify-center p-6">
          <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
            <img
              src="/src/assets/images/corporate_office_background_1797420346658.jpg"
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-[#FAF8F5]/82 backdrop-blur-[1.5px]" />
          </div>
          <div className="relative z-10 max-w-md w-full bg-white border border-stone-200 rounded-lg p-6 shadow-md">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <h1 className="text-base font-bold text-slate-900">Something went wrong</h1>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={this.handleReload}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    Try again
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
